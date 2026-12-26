import { createHash, randomUUID } from 'node:crypto';
import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  CashMovementState,
  CashRegisterState,
  LegalEntityCountry,
  Prisma,
  RegisterReceiptType,
  type CashRegister,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service.js';
import { CashRegisterSiteService } from '../cash-register-site.service.js';
import { toCashRegisterDto } from '../cash-register.mapper.js';
import { CashRegisterService } from '../cash-register.service.js';
import type { CashRegisterDto } from '../dto/cash-register.dto.js';
import type {
  FinanzOnlineStatusDto,
  FinanzOnlineUserDto,
  RegisterReceiptDto,
} from '../dto/austrian-register.dto.js';
import {
  AUSTRIAN_SETUP_ERROR_CODES,
  conflictStep,
  toSetupHttpError,
} from './austrian-setup.errors.js';
import {
  AUSTRIAN_SETUP_PROVIDER,
  type AtProviderReceipt,
  type AtSellerIdentity,
  type AustrianSetupProvider,
} from './austrian-setup.types.js';
import { FiscalProviderAccountService } from './fiscal-provider-account.service.js';
import { toRegisterReceiptDto } from './register-receipt.mapper.js';

/** States of a movement that no longer waits for the signature of a register. */
const NOT_WAITING: CashMovementState[] = [
  CashMovementState.DRAFT,
  CashMovementState.SIGNED,
  CashMovementState.CANCELLED,
  CashMovementState.NOT_REQUIRED,
];

type SellerRow = {
  id: string;
  name: string;
  vat_id: string | null;
  tax_number: string | null;
  address_street: string | null;
  address_zip: string | null;
  address_city: string | null;
};

function sellerIdentity(entity: SellerRow): AtSellerIdentity {
  return {
    legalEntityId: entity.id,
    name: entity.name,
    vatId: entity.vat_id,
    taxNumber: entity.tax_number,
    street: entity.address_street,
    zip: entity.address_zip,
    city: entity.address_city,
  };
}

/** Setup and end of use of Austrian registers at the signing provider (AUT-4498). */
@Injectable()
export class AustrianRegisterService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registers: CashRegisterService,
    private readonly sites: CashRegisterSiteService,
    private readonly accounts: FiscalProviderAccountService,
    @Inject(AUSTRIAN_SETUP_PROVIDER)
    private readonly provider: AustrianSetupProvider,
  ) {}

  async saveFinanzOnlineUser(
    siteId: string,
    dto: FinanzOnlineUserDto,
  ): Promise<FinanzOnlineStatusDto> {
    const { tenantId, site } = await this.sites.loadSite(siteId);
    this.registers.assertCanCreate(site, LegalEntityCountry.AT);
    const verifiedAt = await this.accounts.verifyFinanzOnline(
      tenantId,
      await this.seller(tenantId, site.legal_entity_id),
      {
        participantId: dto.participantId,
        userId: dto.userId,
        pin: dto.pin,
      },
    );
    return { verifiedAt: verifiedAt.toISOString() };
  }

  /**
   * Creates signature unit and register, then reads the start receipt and its check.
   * Repeating it after a lost answer finds what already exists, so no second register appears.
   */
  async setUp(siteId: string, registerId: string): Promise<CashRegisterDto> {
    const { tenantId, site, register } = await this.load(siteId, registerId);
    this.registers.assertCanCreate(site, LegalEntityCountry.AT);
    if (register.state === CashRegisterState.DECOMMISSIONED) {
      throw conflictStep(
        AUSTRIAN_SETUP_ERROR_CODES.STATE_CONFLICT,
        'The register is out of use.',
      );
    }
    const { account, credentials } = await this.accounts.requireVerified(
      tenantId,
      site.legal_entity_id,
    );
    const seller = await this.seller(tenantId, site.legal_entity_id);
    const unitId = await this.accounts.signatureUnitId(account);
    const providerRegisterId = await this.providerRegisterId(register, unitId);
    try {
      await this.provider.ensureSignatureUnit(credentials, unitId, seller);
      const info = await this.provider.ensureRegister(
        credentials,
        providerRegisterId,
        register.name,
      );
      await this.prisma.cashRegister.updateMany({
        where: { id: register.id, tenant_id: tenantId },
        data: { serial_number: info.serialNumber, env: info.env },
      });
      await this.storeReceipts(
        register,
        await this.provider.listProviderReceipts(
          credentials,
          providerRegisterId,
        ),
      );
    } catch (error) {
      throw toSetupHttpError(error);
    }
    await this.activateIfChecked(register);
    return this.dto(tenantId, register.id);
  }

  async decommission(
    siteId: string,
    registerId: string,
  ): Promise<CashRegisterDto> {
    const { tenantId, register } = await this.load(siteId, registerId);
    if (register.state === CashRegisterState.DECOMMISSIONED) {
      return this.dto(tenantId, register.id);
    }
    await this.assertNothingWaits(this.prisma, register);
    const log = register.provider_register_id
      ? await this.decommissionAtProvider(register)
      : null;
    await this.prisma.$transaction(async (tx) => {
      // A no-op update locks the row and waits for a movement that is being added.
      await tx.cashRegister.updateMany({
        where: { id: register.id, tenant_id: tenantId },
        data: { id: register.id },
      });
      await this.assertNothingWaits(tx, register);
      if (log !== null) {
        await tx.registerExport.create({
          data: {
            tenant_id: tenantId,
            site_id: register.site_id,
            register_id: register.id,
            content: log,
            sha256: createHash('sha256').update(log).digest('hex'),
          },
        });
      }
      await tx.cashRegister.updateMany({
        where: {
          id: register.id,
          tenant_id: tenantId,
          state: { not: CashRegisterState.DECOMMISSIONED },
        },
        data: {
          state: CashRegisterState.DECOMMISSIONED,
          in_use_until: new Date(),
        },
      });
    });
    return this.dto(tenantId, register.id);
  }

  async listReceipts(
    siteId: string,
    registerId: string,
  ): Promise<RegisterReceiptDto[]> {
    const { tenantId, register } = await this.load(siteId, registerId);
    const rows = await this.prisma.registerReceipt.findMany({
      where: { tenant_id: tenantId, register_id: register.id },
      orderBy: [{ signed_at: 'asc' }, { id: 'asc' }],
    });
    const seller = await this.seller(tenantId, register.legal_entity_id);
    return rows.map((row) => toRegisterReceiptDto(row, register, seller.name));
  }

  async markPrinted(
    siteId: string,
    registerId: string,
    receiptId: string,
  ): Promise<RegisterReceiptDto> {
    const { tenantId, register } = await this.load(siteId, registerId);
    const where = {
      id: receiptId,
      tenant_id: tenantId,
      register_id: register.id,
    };
    // The first print counts; a reprint keeps its time.
    await this.prisma.registerReceipt.updateMany({
      where: { ...where, printed_at: null },
      data: { printed_at: new Date() },
    });
    const row = await this.prisma.registerReceipt.findFirst({ where });
    if (!row) throw new NotFoundException('Receipt not found');
    const seller = await this.seller(tenantId, register.legal_entity_id);
    return toRegisterReceiptDto(row, register, seller.name);
  }

  private async load(siteId: string, registerId: string) {
    const { tenantId, site } = await this.sites.loadSite(siteId);
    const register = await this.prisma.cashRegister.findFirst({
      where: {
        id: registerId,
        tenant_id: tenantId,
        site_id: siteId,
        country: LegalEntityCountry.AT,
      },
    });
    if (!register) throw new NotFoundException('Cash register not found');
    return { tenantId, site, register };
  }

  private seller(tenantId: string, legalEntityId: string) {
    return this.prisma.legalEntity
      .findFirstOrThrow({
        where: { id: legalEntityId, tenant_id: tenantId },
        select: {
          id: true,
          name: true,
          vat_id: true,
          tax_number: true,
          address_street: true,
          address_zip: true,
          address_city: true,
        },
      })
      .then(sellerIdentity);
  }

  /** Stored before the first call, so a repeat addresses the same provider register. */
  private async providerRegisterId(
    register: CashRegister,
    unitId: string,
  ): Promise<string> {
    const where = { id: register.id, tenant_id: register.tenant_id };
    await this.prisma.cashRegister.updateMany({
      where: { ...where, provider_register_id: null },
      data: { provider_register_id: randomUUID(), provider_unit_id: unitId },
    });
    const stored = await this.prisma.cashRegister.findFirstOrThrow({ where });
    return stored.provider_register_id!;
  }

  private async storeReceipts(
    register: CashRegister,
    receipts: AtProviderReceipt[],
  ) {
    for (const receipt of receipts) {
      const checked = {
        check_result: receipt.check,
        checked_at: receipt.check === 'PENDING' ? null : new Date(),
        answer: receipt.answer as Prisma.InputJsonValue,
      };
      await this.prisma.registerReceipt.upsert({
        where: {
          tenant_id_register_id_provider_receipt_id: {
            tenant_id: register.tenant_id,
            register_id: register.id,
            provider_receipt_id: receipt.id,
          },
        },
        create: {
          tenant_id: register.tenant_id,
          site_id: register.site_id,
          register_id: register.id,
          provider_receipt_id: receipt.id,
          receipt_number: receipt.number,
          receipt_type: receipt.type,
          signed_at: receipt.signedAt,
          ...checked,
        },
        update: checked,
      });
    }
  }

  /** No payment before a positive result: only that makes the register ACTIVE. */
  private async activateIfChecked(register: CashRegister) {
    const passed = await this.prisma.registerReceipt.findFirst({
      where: {
        tenant_id: register.tenant_id,
        register_id: register.id,
        receipt_type: RegisterReceiptType.INITIALIZATION,
        check_result: 'OK',
      },
      select: { id: true },
    });
    if (!passed) return;
    await this.prisma.cashRegister.updateMany({
      where: {
        id: register.id,
        tenant_id: register.tenant_id,
        state: CashRegisterState.PENDING_SETUP,
      },
      data: { state: CashRegisterState.ACTIVE, in_use_from: new Date() },
    });
  }

  private async assertNothingWaits(
    db: Pick<Prisma.TransactionClient, 'cashMovement'>,
    register: CashRegister,
  ) {
    const waiting = await db.cashMovement.findFirst({
      where: {
        tenant_id: register.tenant_id,
        register_id: register.id,
        signing_state: { notIn: NOT_WAITING },
      },
      select: { id: true },
    });
    if (waiting) {
      throw conflictStep(
        AUSTRIAN_SETUP_ERROR_CODES.RECEIPTS_WAITING,
        'Receipts of this register still wait for signing.',
      );
    }
  }

  /** Ends the register at the provider and returns its last data log. */
  private async decommissionAtProvider(
    register: CashRegister,
  ): Promise<string | null> {
    const account = await this.accounts.find(
      register.tenant_id,
      register.legal_entity_id,
    );
    if (!account) return null;
    const credentials = this.accounts.credentialsOf(account);
    const registerId = register.provider_register_id!;
    try {
      // Asked at the provider: a setup with a lost answer left no serial number here.
      const known = await this.provider.decommissionRegister(
        credentials,
        registerId,
      );
      if (!known) return null;
      await this.prisma.cashRegister.updateMany({
        where: { id: register.id, tenant_id: register.tenant_id },
        data: { serial_number: known.serialNumber, env: known.env },
      });
      await this.storeReceipts(
        register,
        await this.provider.listProviderReceipts(credentials, registerId),
      );
      return await this.provider.exportDataLog(credentials, registerId);
    } catch (error) {
      throw toSetupHttpError(error);
    }
  }

  private async dto(tenantId: string, id: string): Promise<CashRegisterDto> {
    const row = await this.prisma.cashRegister.findFirstOrThrow({
      where: { id, tenant_id: tenantId },
      include: this.registers.startReceiptInclude(tenantId),
    });
    return toCashRegisterDto(row);
  }
}
