import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { costDate } from '../import/supplier-link.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  CreateVendorArticleDto,
  UpdateVendorArticleDto,
} from './dto/vendor-article.dto.js';

/** AUT-3712: the supplier's article links kept by hand. */
@Injectable()
export class VendorArticleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  async create(vendorId: string, dto: CreateVendorArticleDto) {
    const tenantId = await this.tenantContext.getTenantId();
    const [vendor, part] = await Promise.all([
      this.prisma.vendor.findFirst({
        where: { id: vendorId, tenant_id: tenantId },
        select: { id: true },
      }),
      this.prisma.catalogItem.findFirst({
        where: { id: dto.catalogItemId, tenant_id: tenantId },
        select: { id: true },
      }),
    ]);
    if (!vendor) throw new NotFoundException(`Vendor ${vendorId} not found`);
    if (!part) {
      throw new NotFoundException({
        code: 'VENDOR_ARTICLE_PART_NOT_FOUND',
        message: 'Part not found.',
      });
    }

    const link = {
      tenant_id: tenantId,
      vendor_id: vendorId,
      catalog_item_id: part.id,
    };
    const articleNo = dto.vendorArticleNo?.trim() ?? '';
    const existing = await this.prisma.vendorArticle.findMany({
      where: link,
      select: { id: true, vendor_article_no: true, last_cost: true },
    });
    if (existing.some((row) => sameNumber(row.vendor_article_no, articleNo))) {
      throw alreadyAssigned();
    }

    const price = dto.lastCost ?? null;
    // A link remembered from a receipt takes the number over instead of standing beside it.
    const unnumbered = existing.find((row) => row.vendor_article_no === '');
    return unique(() =>
      unnumbered
        ? this.prisma.vendorArticle.update({
            where: { id: unnumbered.id, tenant_id: tenantId },
            data: {
              vendor_article_no: articleNo,
              ...(price === null ? {} : priced(unnumbered.last_cost, price)),
            },
          })
        : this.prisma.vendorArticle.create({
            data: {
              ...link,
              vendor_article_no: articleNo,
              ...priced(null, price),
            },
          }),
    );
  }

  async update(vendorId: string, id: string, dto: UpdateVendorArticleDto) {
    const tenantId = await this.tenantContext.getTenantId();
    const current = await this.prisma.vendorArticle.findFirst({
      where: { id, tenant_id: tenantId, vendor_id: vendorId },
    });
    if (!current) throw notFound();

    const articleNo = dto.vendorArticleNo?.trim();
    return unique(() =>
      this.prisma.vendorArticle.update({
        where: { id, tenant_id: tenantId },
        data: {
          ...(articleNo === undefined ? {} : { vendor_article_no: articleNo }),
          ...(dto.lastCost === undefined
            ? {}
            : priced(current.last_cost, dto.lastCost)),
        },
      }),
    );
  }

  async remove(vendorId: string, id: string): Promise<void> {
    const tenantId = await this.tenantContext.getTenantId();
    const { count } = await this.prisma.vendorArticle.deleteMany({
      where: { id, tenant_id: tenantId, vendor_id: vendorId },
    });
    if (count === 0) throw notFound();
  }
}

function priced(previous: Prisma.Decimal | null, next: number | null) {
  return { last_cost: next, ...costDate(previous, next) };
}

const sameNumber = (a: string, b: string) =>
  a.toLowerCase() === b.toLowerCase();

const alreadyAssigned = () =>
  new ConflictException({
    code: 'VENDOR_ARTICLE_EXISTS',
    message: 'This part already has this supplier article number.',
  });

const notFound = () =>
  new NotFoundException({
    code: 'VENDOR_ARTICLE_NOT_FOUND',
    message: 'Supplier article not found.',
  });

async function unique<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      throw alreadyAssigned();
    }
    throw error;
  }
}
