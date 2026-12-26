import {
  Injectable,
  NotFoundException,
  StreamableFile,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma, WarrantyClaimStatus } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import type {
  WarrantyClaimFieldsResponseDto,
  WarrantyReadinessResponseDto,
} from './dto/warranty-setting.dto.js';
import {
  missingWarrantyFields,
  resolveWarrantyValues,
  warrantyShareWarnings,
  type WarrantyFieldValue,
} from './warranty-claim.data.js';
import type { UpdateWarrantyClaimDto } from './dto/warranty-claim.dto.js';
import { syncDamageCaseLines } from './warranty-claim.update.js';
import {
  WARRANTY_CLAIM_ERROR_CODES,
  assertWarrantyClaimAccess,
} from './warranty-claim.rules.js';
import {
  buildWarrantyContext,
  hasFinishedTask,
  loadBrandConfig,
  loadWarrantyContextRow,
  warrantyContextInclude,
  type WarrantyContextRow,
} from './warranty-context.loader.js';
import {
  WARRANTY_FIELDS,
  type WarrantyBrandConfig,
  type WarrantyFieldKey,
} from './warranty-field.catalog.js';
import { warrantyCsvFormatter } from './warranty-transfer.formatter.js';

function incomplete(missing: WarrantyFieldKey[]): never {
  const names = missing.map((key) => WARRANTY_FIELDS[key].label).join(', ');
  throw new UnprocessableEntityException({
    code: WARRANTY_CLAIM_ERROR_CODES.SUBMISSION_INCOMPLETE,
    message: `The brand also asks for: ${names}.`,
    missingFields: missing,
  });
}

/**
 * AUT-4583: the brand's fields of a claim. A draft follows the current setting of the vehicle's brand;
 * from submission on the claim keeps the setting and values it was submitted with.
 */
@Injectable()
export class WarrantyClaimFieldsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
  ) {}

  async fields(
    orderId: string,
    claimId: string,
  ): Promise<WarrantyClaimFieldsResponseDto> {
    const tenantId = await this.scopeToOrder(orderId);
    const row = await loadWarrantyContextRow(
      this.prisma,
      tenantId,
      orderId,
      claimId,
    );
    return this.view(tenantId, row);
  }

  /** Draft claims whose work is finished and that still lack something the brand requires. */
  async readiness(orderId: string): Promise<WarrantyReadinessResponseDto> {
    const tenantId = await this.scopeToOrder(orderId);
    const rows = await this.prisma.warrantyClaim.findMany({
      where: {
        tenant_id: tenantId,
        workshop_order_id: orderId,
        status: WarrantyClaimStatus.DRAFT,
      },
      include: warrantyContextInclude(tenantId),
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const data: WarrantyReadinessResponseDto['data'] = [];
    for (const row of rows.filter(hasFinishedTask)) {
      const { missing } = await this.view(tenantId, row);
      if (missing.length) data.push({ claimId: row.id, missing });
    }
    return { data };
  }

  /** The claim as a file for the portal. Refused while a required field is empty. */
  async transferFile(
    orderId: string,
    claimId: string,
  ): Promise<StreamableFile> {
    const view = await this.fields(orderId, claimId);
    if (!view.fields.length) {
      throw new NotFoundException('The brand of this claim has no setting.');
    }
    if (view.missing.length) incomplete(view.missing);
    const file = warrantyCsvFormatter.render(
      [view.values.map((entry) => entry.value)],
      view.values.map((entry) => ({
        header: WARRANTY_FIELDS[entry.key].label,
      })),
    );
    return new StreamableFile(file.content, {
      type: 'text/csv; charset=utf-8',
      disposition: `attachment; filename="claim-${claimId.slice(0, 8)}.csv"`,
    });
  }

  /** Writes the brand part of a save: the values, the two lines of the damage case and, on submission, the snapshot. */
  async save(
    tx: Prisma.TransactionClient,
    change: {
      tenantId: string;
      orderId: string;
      claimId: string;
      dto: UpdateWarrantyClaimDto;
      data: Prisma.WarrantyClaimUpdateManyMutationInput;
      submitting: boolean;
    },
  ): Promise<void> {
    const { tenantId, orderId, claimId } = change;
    await syncDamageCaseLines(tx, tenantId, claimId, change.dto, change.data);
    if (change.submitting) {
      await this.freeze(tx, tenantId, orderId, claimId);
    }
  }

  /**
   * Runs inside the submitting transaction: refuses a claim with an empty required field, then keeps
   * the setting and every value, so that a later change of either cannot change the submitted claim.
   */
  private async freeze(
    tx: Prisma.TransactionClient,
    tenantId: string,
    orderId: string,
    claimId: string,
  ): Promise<void> {
    const row = await loadWarrantyContextRow(tx, tenantId, orderId, claimId);
    const config = await loadBrandConfig(
      tx,
      tenantId,
      row.workshop_order.vehicle?.make_brand_id,
    );
    if (!config) return;
    const context = await buildWarrantyContext(
      tx,
      tenantId,
      row,
      await this.advisorName(tx, tenantId),
    );
    const missing = missingWarrantyFields(config, context);
    if (missing.length) incomplete(missing);
    await tx.warrantyClaim.updateMany({
      where: { id: claimId, tenant_id: tenantId },
      data: {
        brand_setting_snapshot: config as unknown as Prisma.InputJsonValue,
        submitted_data: resolveWarrantyValues(
          config,
          context,
        ) as unknown as Prisma.InputJsonValue,
      },
    });
  }

  private async view(
    tenantId: string,
    row: WarrantyContextRow,
  ): Promise<WarrantyClaimFieldsResponseDto> {
    const brandId = row.workshop_order.vehicle?.make_brand_id ?? null;
    const current = await loadBrandConfig(this.prisma, tenantId, brandId);
    const draft = row.status === WarrantyClaimStatus.DRAFT && !row.submitted_at;
    const config = draft
      ? current
      : (row.brand_setting_snapshot as unknown as WarrantyBrandConfig | null);
    const answerFile = Boolean(current?.answer);
    const empty = { fields: [], values: [], missing: [], warnings: [] };
    if (!config) return { ...empty, brandId, answerFile };
    return {
      ...(await this.resolve(tenantId, row, config, draft)),
      brandId,
      answerFile,
    };
  }

  private async resolve(
    tenantId: string,
    row: WarrantyContextRow,
    config: WarrantyBrandConfig,
    draft: boolean,
  ) {
    const context = await buildWarrantyContext(
      this.prisma,
      tenantId,
      row,
      await this.advisorName(this.prisma, tenantId),
    );
    const frozen = row.submitted_data as unknown as WarrantyFieldValue[] | null;
    return {
      fields: config.fields,
      values:
        draft || !frozen ? resolveWarrantyValues(config, context) : frozen,
      missing: draft ? missingWarrantyFields(config, context) : [],
      warnings: warrantyShareWarnings(config, context),
    };
  }

  private async advisorName(
    db: Prisma.TransactionClient,
    tenantId: string,
  ): Promise<string> {
    const authUser = this.tenantContext.getAuthenticatedUser();
    if (!authUser?.userId) return '';
    const user = await db.user.findFirst({
      where: { firebaseUid: authUser.userId, active_tenant_id: tenantId },
      select: { firstName: true, lastName: true },
    });
    return [user?.firstName, user?.lastName].filter(Boolean).join(' ');
  }

  /** Role check, and the order must belong to the active site. Returns the tenant. */
  private async scopeToOrder(orderId: string): Promise<string> {
    assertWarrantyClaimAccess(this.tenantContext);
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    const order = await this.prisma.workshopOrder.findFirst({
      where: { id: orderId, tenant_id: tenantId, site_id: siteId },
      select: { id: true },
    });
    if (!order) {
      throw new NotFoundException(`Workshop order ${orderId} not found`);
    }
    return tenantId;
  }
}
