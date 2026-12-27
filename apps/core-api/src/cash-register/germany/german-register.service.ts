import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  CashMovementState,
  CashRegisterState,
  LegalEntityCountry,
  type CashRegister,
  type GermanTseUnit,
  type Prisma,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service.js';
import {
  lockSites,
  lockSitesAndAssertActive,
} from '../../site/document-retarget.helpers.js';
import {
  AUSTRIAN_SETUP_ERROR_CODES,
  conflictStep,
} from '../austria/austrian-setup.errors.js';
import { CashRegisterSiteService } from '../cash-register-site.service.js';
import { toCashRegisterDto } from '../cash-register.mapper.js';
import { CashRegisterService } from '../cash-register.service.js';
import type { CashRegisterDto } from '../dto/cash-register.dto.js';
import { tseRef } from '../payment/register-tse.js';
import { GermanArchiveService } from './export/german-archive.service.js';
import {
  GERMAN_SETUP_ERROR_CODES,
  toGermanSetupError,
} from './german-setup.errors.js';
import { GermanTseUnitService } from './german-tse-unit.service.js';
import {
  GERMAN_TSE_PROVIDER,
  type GermanTseProvider,
} from './german-tse.types.js';

/** Setup and end of use of German registers at the cloud TSE (AUT-4687). */
@Injectable()
export class GermanRegisterService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registers: CashRegisterService,
    private readonly sites: CashRegisterSiteService,
    private readonly units: GermanTseUnitService,
    private readonly archives: GermanArchiveService,
    @Inject(GERMAN_TSE_PROVIDER)
    private readonly tse: GermanTseProvider,
  ) {}

  /**
   * Creates the TSS of the site and the client of the register, then makes the register ACTIVE.
   * Every id is stored before its call, so a repeat goes on at the same step.
   */
  async setUp(siteId: string, registerId: string): Promise<CashRegisterDto> {
    const { tenantId, site, register } = await this.load(siteId, registerId);
    this.registers.assertCanCreate(site, LegalEntityCountry.DE);
    if (register.state === CashRegisterState.DECOMMISSIONED) {
      throw conflictStep(
        AUSTRIAN_SETUP_ERROR_CODES.STATE_CONFLICT,
        'The register is out of use.',
      );
    }
    if (register.state === CashRegisterState.PENDING_SETUP) {
      await this.setUpAtProvider(register);
      await this.prisma.cashRegister.updateMany({
        where: {
          id: register.id,
          tenant_id: tenantId,
          state: CashRegisterState.PENDING_SETUP,
        },
        data: { state: CashRegisterState.ACTIVE, in_use_from: new Date() },
      });
    }
    return this.dto(tenantId, register.id);
  }

  /**
   * Takes the register out of use, then ends its client and, with the last register of the site,
   * stores the export and ends the TSS. Repeating it finishes what is still open.
   */
  async decommission(
    siteId: string,
    registerId: string,
  ): Promise<CashRegisterDto> {
    const { tenantId, register } = await this.load(siteId, registerId);
    if (register.state !== CashRegisterState.DECOMMISSIONED) {
      await this.takeOutOfUse(register);
    }
    if (!register.tse_released_at) await this.release(register);
    return this.dto(tenantId, register.id);
  }

  private async setUpAtProvider(register: CashRegister): Promise<void> {
    const scope = { id: register.id, tenant_id: register.tenant_id };
    await this.prisma.$transaction(async (tx) => {
      await lockSitesAndAssertActive(tx, register.tenant_id, [
        register.site_id,
      ]);
      await this.units.attach(tx, register);
    });
    const attached = await this.prisma.cashRegister.findFirstOrThrow({
      where: scope,
    });
    const unit = (await this.units.find(attached))!;
    const secrets = await this.units.secrets(unit);
    try {
      await this.tse.setUp(tseRef(attached), {
        serialNumber: attached.serial_number!,
        adminPin: secrets.adminPin,
        adminPuk: secrets.adminPuk,
        keepAdminPuk: (puk) => this.units.keepAdminPuk(unit, secrets, puk),
      });
      if (!unit.initialized_at) await this.recordUnit(attached, unit);
    } catch (error) {
      throw toGermanSetupError(error);
    }
  }

  private async recordUnit(register: CashRegister, unit: GermanTseUnit) {
    const info = await this.tse.readUnit(tseRef(register));
    await this.prisma.germanTseUnit.updateMany({
      where: { id: unit.id, tenant_id: unit.tenant_id, initialized_at: null },
      data: {
        serial_number: info.serialNumber,
        certification_id: info.certificationId,
        initialized_at: new Date(),
      },
    });
  }

  private async takeOutOfUse(register: CashRegister): Promise<void> {
    const scope = { id: register.id, tenant_id: register.tenant_id };
    await this.prisma.$transaction(async (tx) => {
      // The lock every new movement takes: none can appear while this runs.
      await lockSites(tx, register.tenant_id, [register.site_id]);
      await this.assertAllClosed(tx, register);
      await tx.cashRegister.updateMany({
        where: scope,
        data: {
          state: CashRegisterState.DECOMMISSIONED,
          in_use_until: new Date(),
        },
      });
      await this.retireUnit(tx, register);
    });
  }

  /** A unit that was never initialized holds nothing and stays for the next register. */
  private async retireUnit(
    tx: Prisma.TransactionClient,
    register: CashRegister,
  ): Promise<void> {
    if (!register.provider_unit_id) return;
    const others = await tx.cashRegister.count({
      where: {
        tenant_id: register.tenant_id,
        provider_unit_id: register.provider_unit_id,
        state: { not: CashRegisterState.DECOMMISSIONED },
      },
    });
    if (others > 0) return;
    await tx.germanTseUnit.updateMany({
      where: {
        tenant_id: register.tenant_id,
        provider_tss_id: register.provider_unit_id,
        initialized_at: { not: null },
        retiring_at: null,
      },
      data: { retiring_at: new Date() },
    });
  }

  private async assertAllClosed(
    tx: Prisma.TransactionClient,
    register: CashRegister,
  ): Promise<void> {
    const movements = {
      tenant_id: register.tenant_id,
      register_id: register.id,
    };
    // Not decided yet, or unsigned and not yet part of a closing.
    const unsigned = await tx.cashMovement.findFirst({
      where: {
        ...movements,
        OR: [
          {
            signing_state: {
              in: [CashMovementState.DRAFT, CashMovementState.PENDING],
            },
          },
          {
            signing_state: CashMovementState.UNSIGNED_TSE_FAILURE,
            closing_id: null,
          },
        ],
      },
      select: { id: true },
    });
    if (unsigned) {
      throw conflictStep(
        AUSTRIAN_SETUP_ERROR_CODES.RECEIPTS_WAITING,
        'Receipts of this register are not signed.',
      );
    }
    const open = await tx.cashMovement.findFirst({
      where: { ...movements, closing_id: null },
      select: { id: true },
    });
    if (open) {
      throw conflictStep(
        GERMAN_SETUP_ERROR_CODES.NOT_CLOSED,
        'Close the day of this register first.',
      );
    }
  }

  private async release(register: CashRegister): Promise<void> {
    const unit = register.provider_unit_id
      ? await this.units.find(register)
      : null;
    // No secrets were stored: nothing was ever sent to the provider.
    if (unit?.secrets_envelope && !unit.disabled_at) {
      try {
        await this.releaseAtProvider(register, unit);
      } catch (error) {
        throw toGermanSetupError(error);
      }
    }
    await this.prisma.cashRegister.updateMany({
      where: { id: register.id, tenant_id: register.tenant_id },
      data: { tse_released_at: new Date() },
    });
  }

  private async releaseAtProvider(
    register: CashRegister,
    unit: GermanTseUnit,
  ): Promise<void> {
    const ref = tseRef(register);
    const { adminPin } = await this.units.secrets(unit);
    // AUT-4495: a TSS ends only with every closing transferred and both files archived.
    const ending = (await this.units.find(register))!;
    if (ending.retiring_at) {
      await this.archives.archiveBeforeEnd(register, ending);
    }
    await this.tse.deregisterClient(ref, adminPin);
    // Read again: taking the register out of use may just have set it.
    const current = (await this.units.find(register))!;
    if (!current.retiring_at) return;
    // Signature unit last, after its export was stored.
    await this.units.storeExport(ref, current);
    await this.archives.keepFinalTseExport(
      register,
      (await this.units.find(register))!,
    );
    await this.tse.disableUnit(ref, adminPin);
    await this.prisma.germanTseUnit.updateMany({
      where: { id: current.id, tenant_id: current.tenant_id },
      data: { disabled_at: new Date() },
    });
  }

  private async load(siteId: string, registerId: string) {
    const { tenantId, site } = await this.sites.loadSite(siteId);
    const register = await this.prisma.cashRegister.findFirst({
      where: {
        id: registerId,
        tenant_id: tenantId,
        site_id: siteId,
        country: LegalEntityCountry.DE,
      },
    });
    if (!register) throw new NotFoundException('Cash register not found');
    return { tenantId, site, register };
  }

  private async dto(tenantId: string, id: string): Promise<CashRegisterDto> {
    const row = await this.prisma.cashRegister.findFirstOrThrow({
      where: { id, tenant_id: tenantId },
    });
    const unit = row.provider_unit_id ? await this.units.find(row) : null;
    return toCashRegisterDto(row, unit);
  }
}
