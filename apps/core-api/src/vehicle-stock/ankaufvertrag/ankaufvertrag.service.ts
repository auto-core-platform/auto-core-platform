import {
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma, type VehiclePurchaseContractVersion } from '@prisma/client';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { toKaufvertragSnapshotBranding } from '../kaufvertrag/kaufvertrag-snapshot.js';
import { resolveBrandingSnapshot } from '../../invoices/invoice-snapshot-v2.helpers.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { SiteContextService } from '../../site/site-context.service.js';
import { vehiclePurchaseScope } from '../vehicle-purchase-scope.js';
import { VehicleCostVisibility } from '../vehicle-cost-visibility.js';
import { toPayableContract } from '../payables/vehicle-payable.mapper.js';
import { assertNoAccountNumber } from './ankaufvertrag-account-number.js';
import { AnkaufvertragArchiveService } from './ankaufvertrag-archive.service.js';
import {
  assertContractPurchase,
  PURCHASE_CONTRACT_INCLUDE,
  resolveAnkaufvertragFacts,
  type ContractPurchase,
} from './ankaufvertrag-facts.js';
import {
  buildAnkaufvertragSnapshot,
  hashAnkaufvertragSnapshot,
} from './ankaufvertrag-snapshot.js';
import type {
  PurchaseContractStateDto,
  SavePurchaseContractDetailsDto,
} from './dto/purchase-contract.dto.js';

/**
 * The declarations of the seller, which may still be incomplete; printing asks for the rest. A loan
 * that is not open keeps neither bank nor amount.
 */
function detailsData(dto: SavePurchaseContractDetailsDto) {
  // A missing answer clears the stored one.
  const { payment_way = null, loan_open = null, key_count = null } = dto;
  return {
    payment_way,
    loan_open,
    loan_bank: dto.loan_open ? (dto.loan_bank ?? null) : null,
    loan_amount: dto.loan_open ? (dto.loan_amount ?? null) : null,
    known_accidents: dto.known_accidents ?? null,
    known_defects: dto.known_defects ?? null,
    key_count,
    handed_over_documents: dto.handed_over_documents ?? null,
  };
}

/** "Ankaufvertrag" of a vehicle purchase (AUT-4509): declarations, printed versions and their files. */
@Injectable()
export class AnkaufvertragService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly archives: AnkaufvertragArchiveService,
    private readonly costVisibility: VehicleCostVisibility,
  ) {}

  /**
   * A contract file shows the purchase price, which only `vehicle_stock.cost.read` may see once the
   * purchase is no longer a draft (AUT-3578). A file cannot be redacted, so it is refused.
   */
  private async assertPriceReadable(purchase: { status: string }) {
    if (purchase.status === 'DRAFT') return;
    if (await this.costVisibility.canRead()) return;
    throw new ForbiddenException({
      code: 'VEHICLE_PURCHASE_COST_PERMISSION_REQUIRED',
      message: 'The purchase price of this purchase needs the cost permission.',
    });
  }

  /** Guards the download of the signed copy, which shows the price as well. */
  async assertSignedCopyReadable(id: string): Promise<void> {
    const { purchase } = await this.find(id);
    await this.assertPriceReadable(purchase);
  }

  private async find(id: string) {
    const { tenantId, siteIds } = await vehiclePurchaseScope(
      this.tenantContext,
      this.siteContext,
    );
    const purchase = await this.prisma.vehiclePurchase.findFirst({
      where: { id, tenant_id: tenantId, site_id: { in: siteIds } },
      include: PURCHASE_CONTRACT_INCLUDE,
    });
    if (!purchase) {
      throw new NotFoundException({
        code: 'VEHICLE_PURCHASE_NOT_FOUND',
        message: `Vehicle purchase ${id} not found`,
      });
    }
    return { tenantId, purchase };
  }

  async getState(id: string): Promise<PurchaseContractStateDto> {
    const { tenantId, purchase } = await this.find(id);
    const versions = await this.listVersions(tenantId, id);
    const [latest] = versions;
    const signed = toPayableContract(purchase);
    return {
      details: {
        payment_way: purchase.payment_way,
        loan_open: purchase.loan_open,
        loan_bank: purchase.loan_bank,
        loan_amount: purchase.loan_amount?.toFixed(2) ?? null,
        known_accidents: purchase.known_accidents,
        known_defects: purchase.known_defects,
        key_count: purchase.key_count,
        handed_over_documents: purchase.handed_over_documents,
      },
      versions: versions.map((row) => ({
        version: row.version,
        text_version: row.text_version,
        created_at: row.createdAt,
      })),
      up_to_date: latest
        ? await this.matchesCurrentFacts(tenantId, purchase, latest)
        : false,
      signed_copy: signed && {
        ...signed,
        uploadedAt: signed.uploadedAt.toISOString(),
      },
    };
  }

  async saveDetails(
    id: string,
    dto: SavePurchaseContractDetailsDto,
  ): Promise<PurchaseContractStateDto> {
    const { tenantId, purchase } = await this.find(id);
    assertContractPurchase(purchase);
    assertNoAccountNumber([
      dto.loan_bank,
      dto.known_accidents,
      dto.known_defects,
      dto.handed_over_documents,
    ]);
    await this.prisma.vehiclePurchase.updateMany({
      where: { id, tenant_id: tenantId },
      data: detailsData(dto),
    });
    return this.getState(id);
  }

  /** Prints the purchase as it is now; unchanged facts keep the newest version. */
  async createVersion(id: string): Promise<PurchaseContractStateDto> {
    const { tenantId, purchase } = await this.find(id);
    await this.assertPriceReadable(purchase);
    const { snapshot, snapshotSha256 } = await this.prepare(tenantId, purchase);
    const [latest] = await this.listVersions(tenantId, id);
    if (latest?.snapshot_sha256 === snapshotSha256) return this.getState(id);

    const archive = await this.archives.renderAndArchive(
      { tenantId, purchaseId: id, snapshotSha256 },
      snapshot,
    );
    try {
      await this.prisma.vehiclePurchaseContractVersion.create({
        data: {
          tenant_id: tenantId,
          vehicle_purchase_id: id,
          version: (latest?.version ?? 0) + 1,
          text_version: snapshot.text_version,
          snapshot,
          snapshot_sha256: snapshotSha256,
          archive_bucket: archive.bucket,
          archive_key: archive.key,
          archive_generation: archive.generation,
          archive_sha256: archive.sha256,
        },
      });
    } catch (error) {
      // A second click took the version number first; its contract is shown.
      const duplicate =
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002';
      if (!duplicate) throw error;
    }
    return this.getState(id);
  }

  async getVersionPdf(
    id: string,
    version: number,
  ): Promise<{ body: Buffer; filename: string }> {
    const { tenantId, purchase } = await this.find(id);
    await this.assertPriceReadable(purchase);
    const row = await this.prisma.vehiclePurchaseContractVersion.findFirst({
      where: { tenant_id: tenantId, vehicle_purchase_id: id, version },
    });
    if (!row)
      throw new NotFoundException({
        code: 'VEHICLE_PURCHASE_CONTRACT_NOT_FOUND',
        message: 'Purchase contract not found',
      });
    const body = await this.archives.read(
      { tenantId, purchaseId: id, snapshotSha256: row.snapshot_sha256 },
      {
        bucket: row.archive_bucket,
        key: row.archive_key,
        generation: row.archive_generation,
        sha256: row.archive_sha256,
      },
    );
    const number = purchase.purchase_number.replace(/[^A-Za-z0-9]+/g, '_');
    return { body, filename: `ankaufvertrag-${number}-v${version}.pdf` };
  }

  private listVersions(
    tenantId: string,
    purchaseId: string,
  ): Promise<VehiclePurchaseContractVersion[]> {
    return this.prisma.vehiclePurchaseContractVersion.findMany({
      where: { tenant_id: tenantId, vehicle_purchase_id: purchaseId },
      orderBy: { version: 'desc' },
    });
  }

  private async prepare(tenantId: string, purchase: ContractPurchase) {
    const { legalEntityId, facts } = resolveAnkaufvertragFacts(purchase);
    const branding = toKaufvertragSnapshotBranding(
      await this.prisma.$transaction((tx) =>
        resolveBrandingSnapshot(tx, tenantId, legalEntityId, new Date()),
      ),
    );
    const snapshot = buildAnkaufvertragSnapshot({ ...facts, branding });
    return {
      snapshot,
      snapshotSha256: hashAnkaufvertragSnapshot(snapshot),
    };
  }

  private async matchesCurrentFacts(
    tenantId: string,
    purchase: ContractPurchase,
    latest: VehiclePurchaseContractVersion,
  ): Promise<boolean> {
    try {
      const { snapshotSha256 } = await this.prepare(tenantId, purchase);
      return latest.snapshot_sha256 === snapshotSha256;
    } catch (error) {
      // A purchase that can no longer be printed differs from its last contract.
      if (error instanceof UnprocessableEntityException) return false;
      throw error;
    }
  }
}
