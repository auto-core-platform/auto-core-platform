import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { SiteContextService } from '../../site/site-context.service.js';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import type {
  ApplicableLaborPackagesResponseDto,
  CreateLaborPackageDto,
  LaborPackageListResponseDto,
  LaborPackageResponseDto,
  LaborPackageVersionInputDto,
  ListLaborPackagesQueryDto,
  UpdateLaborPackageDto,
} from '../dto/labor-package.dto.js';
import {
  packageInclude,
  toLaborPackageResponse,
} from './labor-package.mapper.js';
import {
  assertValidVersionInput,
  LABOR_PACKAGE_ERROR_CODES,
} from './labor-package.validation.js';
import { siteBusinessDay } from './labor-package-business-day.js';
import {
  selectPackageVersion,
  windowsOverlap,
} from './labor-package-version.select.js';
import { loadVehicleMakeKey } from '../../vehicle/vehicle-make-brand.js';

const toDay = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const APPLICABLE_LIMIT = 100;
const DAY_MS = 24 * 60 * 60 * 1000;
const searchFilter = (term: string): Prisma.LaborPackageWhereInput[] => [
  { code: { contains: term, mode: 'insensitive' } },
  { name: { contains: term, mode: 'insensitive' } },
];
/** Every word must match code or name, in any order. */
const wordFilters = (term: string): Prisma.LaborPackageWhereInput[] =>
  term
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => ({ OR: searchFilter(word) }));
/** Keeps the code order, except that the package whose code is the term leads. */
function exactCodeFirst<T extends { code: string }>(
  rows: T[],
  term: string,
): T[] {
  const rank = (row: T) =>
    row.code.toLowerCase() === term.toLowerCase() ? 0 : 1;
  return [...rows].sort((a, b) => rank(a) - rank(b));
}
const trimOrNull = (value: string | null | undefined) =>
  value?.trim() ? value.trim() : null;

@Injectable()
export class LaborPackageService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
  ) {}

  async list(
    query: ListLaborPackagesQueryDto,
  ): Promise<LaborPackageListResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const search = query.search?.trim();
    const limit = Math.min(Math.max(Number(query.limit) || 100, 1), 200);
    const rows = await this.prisma.laborPackage.findMany({
      where: {
        tenant_id: tenantId,
        ...(query.includeInactive === 'true' ? {} : { is_active: true }),
        ...(search ? { OR: searchFilter(search) } : {}),
      },
      orderBy: [{ code: 'asc' }, { id: 'asc' }],
      take: limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      include: packageInclude,
    });
    const page = rows.slice(0, limit);
    return {
      items: page.map(toLaborPackageResponse),
      nextCursor: rows.length > limit ? page[page.length - 1].id : null,
    };
  }

  async get(id: string): Promise<LaborPackageResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    return toLaborPackageResponse(await this.load(tenantId, id));
  }

  async applicable(
    vehicleId: string,
    search?: string,
    offset = 0,
  ): Promise<ApplicableLaborPackagesResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const vehicle = await this.prisma.vehicle.findFirst({
      where: { id: vehicleId, tenant_id: tenantId },
      select: { make: true, model: true, year: true, make_brand_id: true },
    });
    if (!vehicle) {
      throw new NotFoundException(`Vehicle ${vehicleId} not found`);
    }
    const today = await siteBusinessDay(
      this.prisma,
      tenantId,
      await this.siteContext.getSiteId(),
    );
    const term = search?.trim() ?? '';
    const facts = {
      ...vehicle,
      makeKey: await loadVehicleMakeKey(this.prisma, tenantId),
    };
    // No `take`: model and year are checked below, and the page is cut from the
    // fitting packages only.
    const packages = await this.prisma.laborPackage.findMany({
      where: {
        tenant_id: tenantId,
        is_active: true,
        OR: [{ make_brand_id: null }, { make_brand_id: vehicle.make_brand_id }],
        versions: {
          some: {
            valid_from: { lte: today },
            OR: [{ valid_to: null }, { valid_to: { gte: today } }],
          },
        },
        AND: wordFilters(term),
      },
      orderBy: { code: 'asc' },
      include: { versions: true },
    });
    const fitting = exactCodeFirst(packages, term).flatMap((pkg) => {
      const version = selectPackageVersion(pkg.versions, today, facts);
      return version
        ? [
            {
              package_id: pkg.id,
              code: pkg.code,
              name: pkg.name,
              version_id: version.id,
              version: version.version,
              fixed_price_net: version.fixed_price_net?.toFixed(2) ?? null,
            },
          ]
        : [];
    });
    const end = offset + APPLICABLE_LIMIT;
    return {
      items: fitting.slice(offset, end),
      hasMore: fitting.length > end,
    };
  }

  async create(dto: CreateLaborPackageDto): Promise<LaborPackageResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    assertValidVersionInput(dto.version);
    try {
      const id = await this.prisma.$transaction(async (tx) => {
        const version = await this.resolveReferences(
          tx,
          tenantId,
          dto.version,
          dto.makeBrandId,
        );
        const created = await tx.laborPackage.create({
          data: {
            tenant_id: tenantId,
            code: dto.code.trim(),
            name: dto.name.trim(),
            make_brand_id: dto.makeBrandId ?? null,
            description: trimOrNull(dto.description),
          },
        });
        await this.insertVersion(tx, tenantId, created.id, 1, version);
        return created.id;
      });
      return toLaborPackageResponse(await this.load(tenantId, id));
    } catch (error) {
      this.rethrowCodeTaken(error);
    }
  }

  async update(
    id: string,
    dto: UpdateLaborPackageDto,
  ): Promise<LaborPackageResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    await this.load(tenantId, id);
    if (dto.makeBrandId != null) {
      await this.assertBrand(this.prisma, tenantId, dto.makeBrandId);
    }
    await this.prisma.laborPackage.updateMany({
      where: { id, tenant_id: tenantId },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.makeBrandId !== undefined
          ? { make_brand_id: dto.makeBrandId }
          : {}),
        ...(dto.description !== undefined
          ? { description: trimOrNull(dto.description) }
          : {}),
        ...(dto.isActive !== undefined ? { is_active: dto.isActive } : {}),
      },
    });
    return toLaborPackageResponse(await this.load(tenantId, id));
  }

  async addVersion(
    id: string,
    dto: LaborPackageVersionInputDto,
  ): Promise<LaborPackageResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    assertValidVersionInput(dto);
    await this.runLocked(tenantId, id, async (tx) => {
      const resolved = await this.resolveReferences(
        tx,
        tenantId,
        dto,
        undefined,
      );
      await this.closeOpenEndedVersion(
        tx,
        tenantId,
        id,
        toDay(resolved.validFrom),
      );
      await this.assertNoOverlap(tx, tenantId, id, resolved, null);
      const last = await tx.laborPackageVersion.aggregate({
        where: { tenant_id: tenantId, package_id: id },
        _max: { version: true },
      });
      await this.insertVersion(
        tx,
        tenantId,
        id,
        (last._max.version ?? 0) + 1,
        resolved,
      );
    });
    return toLaborPackageResponse(await this.load(tenantId, id));
  }

  async updateVersion(
    id: string,
    versionId: string,
    dto: LaborPackageVersionInputDto,
  ): Promise<LaborPackageResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    assertValidVersionInput(dto);
    await this.runLocked(tenantId, id, async (tx) => {
      const existing = await tx.laborPackageVersion.findFirst({
        where: { id: versionId, tenant_id: tenantId, package_id: id },
        select: { id: true },
      });
      if (!existing) {
        throw new NotFoundException(`Package version ${versionId} not found`);
      }
      const resolved = await this.resolveReferences(
        tx,
        tenantId,
        dto,
        undefined,
      );
      await this.assertNoOverlap(tx, tenantId, id, resolved, versionId);
      await tx.laborPackageVersion.update({
        where: { id: versionId },
        data: this.versionData(resolved),
      });
      await tx.laborPackageItem.deleteMany({
        where: { tenant_id: tenantId, version_id: versionId },
      });
      await this.insertItems(tx, tenantId, versionId, resolved);
    });
    return toLaborPackageResponse(await this.load(tenantId, id));
  }

  /** An open-ended version ends the day before a later version starts. */
  private async closeOpenEndedVersion(
    tx: Prisma.TransactionClient,
    tenantId: string,
    packageId: string,
    newFrom: Date,
  ) {
    await tx.laborPackageVersion.updateMany({
      where: {
        tenant_id: tenantId,
        package_id: packageId,
        valid_to: null,
        valid_from: { lt: newFrom },
      },
      data: { valid_to: new Date(newFrom.getTime() - DAY_MS) },
    });
  }

  private async load(tenantId: string, id: string) {
    const record = await this.prisma.laborPackage.findFirst({
      where: { id, tenant_id: tenantId },
      include: packageInclude,
    });
    if (!record) {
      throw new NotFoundException(`Labor package ${id} not found`);
    }
    return record;
  }

  private runLocked(
    tenantId: string,
    id: string,
    run: (tx: Prisma.TransactionClient) => Promise<void>,
  ) {
    return this.prisma.$transaction(
      async (tx) => {
        await this.lockPackage(tx, tenantId, id);
        await run(tx);
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  private async lockPackage(
    tx: Prisma.TransactionClient,
    tenantId: string,
    id: string,
  ) {
    // A no-op update takes the row lock, serializing version numbering and
    // overlap checks of one package until the transaction ends.
    const lock = await tx.laborPackage.updateMany({
      where: { id, tenant_id: tenantId },
      data: { updatedAt: new Date() },
    });
    if (lock.count === 0) {
      throw new NotFoundException(`Labor package ${id} not found`);
    }
  }

  private versionData(dto: LaborPackageVersionInputDto) {
    return {
      valid_from: toDay(dto.validFrom),
      valid_to: dto.validTo ? toDay(dto.validTo) : null,
      fixed_price_net:
        dto.fixedPriceNet == null
          ? null
          : new Prisma.Decimal(dto.fixedPriceNet),
      fit_make: trimOrNull(dto.fitMake),
      fit_model: trimOrNull(dto.fitModel),
      fit_year_from: dto.fitYearFrom ?? null,
      fit_year_to: dto.fitYearTo ?? null,
    };
  }

  private async insertVersion(
    tx: Prisma.TransactionClient,
    tenantId: string,
    packageId: string,
    version: number,
    dto: LaborPackageVersionInputDto,
  ) {
    const created = await tx.laborPackageVersion.create({
      data: {
        tenant_id: tenantId,
        package_id: packageId,
        version,
        ...this.versionData(dto),
      },
    });
    await this.insertItems(tx, tenantId, created.id, dto);
  }

  private async insertItems(
    tx: Prisma.TransactionClient,
    tenantId: string,
    versionId: string,
    dto: LaborPackageVersionInputDto,
  ) {
    await tx.laborPackageItem.createMany({
      data: dto.items.map((item, index) => ({
        tenant_id: tenantId,
        version_id: versionId,
        sort_order: index,
        type: item.type,
        description: trimOrNull(item.description),
        labor_operation_id:
          item.type === 'LABOR' ? item.laborOperationId : null,
        catalog_item_id: item.type === 'PART' ? item.catalogItemId : null,
        quantity: new Prisma.Decimal(item.quantity),
        unit_price:
          item.unitPrice == null ? null : new Prisma.Decimal(item.unitPrice),
      })),
    });
  }

  private async assertNoOverlap(
    tx: Prisma.TransactionClient,
    tenantId: string,
    packageId: string,
    dto: LaborPackageVersionInputDto,
    ignoreVersionId: string | null,
  ) {
    const others = await tx.laborPackageVersion.findMany({
      where: {
        tenant_id: tenantId,
        package_id: packageId,
        ...(ignoreVersionId ? { id: { not: ignoreVersionId } } : {}),
      },
      select: { valid_from: true, valid_to: true },
    });
    const next = {
      valid_from: toDay(dto.validFrom),
      valid_to: dto.validTo ? toDay(dto.validTo) : null,
    };
    if (others.some((other) => windowsOverlap(other, next))) {
      throw new ConflictException({
        code: LABOR_PACKAGE_ERROR_CODES.VERSION_OVERLAP,
        message:
          'The validity period overlaps another version of this package.',
      });
    }
  }

  private async assertBrand(
    db: Pick<PrismaService, 'brand'> | Prisma.TransactionClient,
    tenantId: string,
    brandId: number,
  ) {
    const brand = await db.brand.findFirst({
      where: { id: brandId, tenant_id: tenantId },
      select: { id: true },
    });
    if (!brand) {
      throw new NotFoundException(`Brand ${brandId} not found`);
    }
  }

  /** Replaces operation codes and part SKUs by ids; every id must belong to the tenant. */
  private async resolveReferences(
    tx: Prisma.TransactionClient,
    tenantId: string,
    dto: LaborPackageVersionInputDto,
    makeBrandId: number | null | undefined,
  ): Promise<LaborPackageVersionInputDto> {
    if (makeBrandId != null) {
      await this.assertBrand(tx, tenantId, makeBrandId);
    }
    const codes = [
      ...new Set(
        dto.items.flatMap((i) =>
          !i.laborOperationId && i.laborOperationCode?.trim()
            ? [i.laborOperationCode.trim()]
            : [],
        ),
      ),
    ];
    const skus = [
      ...new Set(
        dto.items.flatMap((i) =>
          !i.catalogItemId && i.catalogItemSku?.trim()
            ? [i.catalogItemSku.trim()]
            : [],
        ),
      ),
    ];
    const [ops, parts] = await Promise.all([
      codes.length
        ? tx.laborOperation.findMany({
            where: {
              tenant_id: tenantId,
              OR: codes.map((code) => ({
                code: { equals: code, mode: 'insensitive' as const },
              })),
            },
            select: { id: true, code: true },
          })
        : [],
      skus.length
        ? tx.catalogItem.findMany({
            where: {
              tenant_id: tenantId,
              OR: skus.map((sku) => ({
                sku: { equals: sku, mode: 'insensitive' as const },
              })),
            },
            select: { id: true, sku: true },
          })
        : [],
    ]);
    const opByCode = caseInsensitiveLookup(ops.map((o) => [o.code, o.id]));
    const partBySku = caseInsensitiveLookup(parts.map((p) => [p.sku, p.id]));
    const resolved = {
      ...dto,
      items: dto.items.map((item) => ({
        ...item,
        laborOperationId:
          item.laborOperationId ??
          opByCode(item.laborOperationCode?.trim() ?? '') ??
          null,
        catalogItemId:
          item.catalogItemId ??
          partBySku(item.catalogItemSku?.trim() ?? '') ??
          null,
      })),
    };
    await this.assertIdsExist(tx, tenantId, resolved);
    return resolved;
  }

  private async assertIdsExist(
    tx: Prisma.TransactionClient,
    tenantId: string,
    dto: LaborPackageVersionInputDto,
  ) {
    dto.items.forEach((item, index) => {
      const missingOp = item.type === 'LABOR' && !item.laborOperationId;
      const missingPart = item.type === 'PART' && !item.catalogItemId;
      if (!missingOp && !missingPart) return;
      throw new UnprocessableEntityException({
        code: missingOp
          ? LABOR_PACKAGE_ERROR_CODES.OPERATION_NOT_FOUND
          : LABOR_PACKAGE_ERROR_CODES.PART_NOT_FOUND,
        message: 'A referenced labor operation or part does not exist.',
        position: String(index + 1),
        reference: (
          (missingOp ? item.laborOperationCode : item.catalogItemSku) ?? ''
        ).trim(),
      });
    });
    const opIds = [
      ...new Set(
        dto.items.flatMap((i) =>
          i.laborOperationId ? [i.laborOperationId] : [],
        ),
      ),
    ];
    const partIds = [
      ...new Set(
        dto.items.flatMap((i) => (i.catalogItemId ? [i.catalogItemId] : [])),
      ),
    ];
    const [ops, parts] = await Promise.all([
      opIds.length
        ? tx.laborOperation.count({
            where: { tenant_id: tenantId, id: { in: opIds } },
          })
        : 0,
      partIds.length
        ? tx.catalogItem.count({
            where: { tenant_id: tenantId, id: { in: partIds } },
          })
        : 0,
    ]);
    if (ops !== opIds.length || parts !== partIds.length) {
      throw new UnprocessableEntityException({
        code: LABOR_PACKAGE_ERROR_CODES.ITEMS_INVALID,
        message: 'A referenced labor operation or part does not exist.',
      });
    }
  }

  private rethrowCodeTaken(error: unknown): never {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      throw new ConflictException({
        code: LABOR_PACKAGE_ERROR_CODES.CODE_TAKEN,
        message: 'A package with this code already exists.',
      });
    }
    throw error;
  }
}

/** Exact match wins; otherwise the reference matches regardless of letter case. */
function caseInsensitiveLookup(
  entries: Array<[string, string]>,
): (reference: string) => string | undefined {
  const exact = new Map(entries);
  const folded = new Map(entries.map(([key, id]) => [key.toLowerCase(), id]));
  return (reference) =>
    exact.get(reference) ?? folded.get(reference.toLowerCase());
}
