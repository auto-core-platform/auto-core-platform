import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import iconv from 'iconv-lite';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { SiteContextService } from '../../site/site-context.service.js';
import type {
  SaveOrderFormatDto,
  SaveOrderSettingDto,
} from '../dto/order-file.dto.js';
import { ORDER_FILE_ERROR_CODES as CODES } from './order-file.constants.js';
import { columnsOf, lineFieldsInRecords } from './order-file.build.js';
import type { OrderFileSpec } from './order-file.format.js';
import { configurableFormatter } from './order-file.formatter.js';
import { groupLines } from './order-file.lines.js';
import {
  loadOrder,
  loadSettings,
  orderTypesOf,
  toRows,
  type LoadedSetting,
} from './order-file.loader.js';

function assertUsableSpec(spec: OrderFileSpec): void {
  const invalid = columnsOf(spec).some(
    (column) =>
      (column.field === 'fixed' && !column.text) ||
      (spec.fileType === 'FIXED' && !column.length),
  );
  if (invalid || lineFieldsInRecords(spec)) {
    throw new BadRequestException({
      code: CODES.ORDER_FORMAT_INVALID,
      message:
        'A fixed text needs a text, a fixed width column a length, and a header or trailer no line fields.',
    });
  }
}

const isUniqueViolation = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError &&
  error.code === 'P2002';

function toSetting(setting: LoadedSetting) {
  return {
    id: setting.id,
    brandId: setting.brand_id,
    brandName: setting.brand?.name ?? null,
    method: setting.method,
    formatId: setting.format_id,
    portalUrl: setting.portal_url,
    customerNumber: setting.customer_number,
    orderTypes: orderTypesOf(setting.order_types),
    brandPrefix: setting.brand_prefix,
    shortNumberFrom: setting.short_number_from,
    shortNumberTo: setting.short_number_to,
  };
}

function shortRange(dto: SaveOrderSettingDto) {
  const from = dto.shortNumberFrom ?? null;
  const to = dto.shortNumberTo ?? null;
  if ((from === null) !== (to === null) || (from ?? 0) > (to ?? 0)) {
    throw new BadRequestException({
      code: CODES.ORDER_SETTING_INVALID,
      message: 'The number range needs a start and an end that is not lower.',
    });
  }
  return { short_number_from: from, short_number_to: to };
}

function settingData(dto: SaveOrderSettingDto, formatId: string | null) {
  return {
    method: dto.method,
    format_id: formatId,
    portal_url: dto.portalUrl || null,
    customer_number: dto.customerNumber?.trim() || null,
    brand_prefix: dto.brandPrefix?.trim() || null,
    ...shortRange(dto),
    order_types: dto.orderTypes.map((type) => ({
      name: type.name.trim(),
      code: type.code.trim(),
      // Only a file setting has formats.
      formatId: formatId ? (type.formatId ?? null) : null,
    })),
  };
}

/** AUT-4579: file formats and the ordering setup per supplier and brand. Everything is tenant scoped. */
@Injectable()
export class OrderSetupService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
    @Inject(SiteContextService)
    private readonly siteContext: SiteContextService,
  ) {}

  async listFormats() {
    const tenantId = await this.tenantContext.getTenantId();
    return this.prisma.orderFileFormat.findMany({
      where: { tenant_id: tenantId },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, kind: true, spec: true },
    });
  }

  async saveFormat(dto: SaveOrderFormatDto, id?: string) {
    assertUsableSpec(dto.spec);
    const tenantId = await this.tenantContext.getTenantId();
    const data = {
      name: dto.name.trim(),
      spec: dto.spec as unknown as Prisma.InputJsonValue,
    };
    const select = { id: true, name: true, kind: true, spec: true };
    try {
      if (!id) {
        return await this.prisma.orderFileFormat.create({
          data: { tenant_id: tenantId, ...data },
          select,
        });
      }
      await this.assertFormat(tenantId, id);
      return await this.prisma.orderFileFormat.update({
        where: { id, tenant_id: tenantId },
        data,
        select,
      });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      throw new ConflictException({
        code: CODES.ORDER_FORMAT_NAME_TAKEN,
        message: 'A format with this name exists.',
      });
    }
  }

  async removeFormat(id: string) {
    const tenantId = await this.tenantContext.getTenantId();
    await this.assertFormat(tenantId, id);
    const settings = await this.prisma.vendorOrderSetting.findMany({
      where: { tenant_id: tenantId },
      select: { format_id: true, order_types: true },
    });
    const used = settings.some(
      (setting) =>
        setting.format_id === id ||
        orderTypesOf(setting.order_types).some((type) => type.formatId === id),
    );
    if (used) {
      throw new ConflictException({
        code: CODES.ORDER_FORMAT_IN_USE,
        message: 'A supplier still uses this format.',
      });
    }
    await this.prisma.orderFileFormat.delete({
      where: { id, tenant_id: tenantId },
    });
  }

  async listSettings(vendorId: string) {
    const tenantId = await this.tenantContext.getTenantId();
    await this.assertVendor(tenantId, vendorId);
    const settings = await loadSettings(this.prisma, tenantId, vendorId);
    return settings.map(toSetting);
  }

  /** One setting per supplier and brand: saving the same brand again replaces it. */
  async saveSetting(vendorId: string, dto: SaveOrderSettingDto) {
    const tenantId = await this.tenantContext.getTenantId();
    await this.assertVendor(tenantId, vendorId);
    const brandId = dto.brandId ?? null;
    await this.assertBrand(tenantId, brandId);
    const data = settingData(dto, await this.formatIdOf(tenantId, dto));
    const existing = await this.prisma.vendorOrderSetting.findFirst({
      where: { tenant_id: tenantId, vendor_id: vendorId, brand_id: brandId },
      select: { id: true, short_number_from: true, short_number_to: true },
    });
    if (existing) {
      const newRange =
        existing.short_number_from !== data.short_number_from ||
        existing.short_number_to !== data.short_number_to;
      await this.prisma.vendorOrderSetting.update({
        where: { id: existing.id, tenant_id: tenantId },
        data: newRange ? { ...data, last_short_number: null } : data,
      });
    } else {
      await this.prisma.vendorOrderSetting.create({
        data: {
          tenant_id: tenantId,
          vendor_id: vendorId,
          brand_id: brandId,
          ...data,
        },
      });
    }
    return this.listSettings(vendorId);
  }

  private async assertBrand(tenantId: string, brandId: number | null) {
    if (brandId === null) return;
    const brand = await this.prisma.brand.findFirst({
      where: { id: brandId, tenant_id: tenantId },
      select: { id: true },
    });
    if (!brand) throw new NotFoundException('Brand not found');
  }

  /** Only a file setting has a format, and it needs one. */
  private async formatIdOf(tenantId: string, dto: SaveOrderSettingDto) {
    if (dto.method !== 'FILE') return null;
    if (!dto.formatId) {
      throw new BadRequestException({
        code: CODES.ORDER_FORMAT_INVALID,
        message: 'Choose a file format.',
      });
    }
    const ids = [
      dto.formatId,
      ...dto.orderTypes.flatMap((type) => type.formatId ?? []),
    ];
    for (const id of new Set(ids)) await this.assertFormat(tenantId, id);
    return dto.formatId;
  }

  async removeSetting(vendorId: string, id: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const { count } = await this.prisma.vendorOrderSetting.deleteMany({
      where: { id, tenant_id: tenantId, vendor_id: vendorId },
    });
    if (count === 0) throw new NotFoundException('Order setting not found');
  }

  /** Real orders of the supplier to preview a format with. */
  async previewOrders(vendorId: string) {
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    const orders = await this.prisma.purchaseOrder.findMany({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        vendor_id: vendorId,
        items: { some: {} },
      },
      orderBy: { createdAt: 'desc' },
      take: 20,
      select: { id: true, order_number: true },
    });
    return orders.map((o) => ({ id: o.id, orderNumber: o.order_number }));
  }

  async preview(spec: OrderFileSpec, purchaseOrderId: string) {
    assertUsableSpec(spec);
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    const loaded = await loadOrder(
      this.prisma,
      tenantId,
      siteId,
      purchaseOrderId,
    );
    const settings = await loadSettings(
      this.prisma,
      tenantId,
      loaded.order.vendor_id,
    );
    const grouped = groupLines(loaded.lines, settings);
    // Sample numbers: the preview reserves none.
    const sample = { fileCounter: 1, shortNumber: 1 };
    const rows = [
      ...grouped.groups.flatMap((g) =>
        toRows(loaded, g.lines, g.setting, sample),
      ),
      ...toRows(loaded, grouped.unassigned, undefined, sample),
    ].sort((a, b) => Number(a.lineNumber) - Number(b.lineNumber));
    const { content, issues } = configurableFormatter.render(rows, spec);
    const encoding = spec.charset.startsWith('utf-8')
      ? 'utf8'
      : spec.charset === 'windows-1252'
        ? 'win1252'
        : 'latin1';
    return { content: iconv.decode(content, encoding), issues };
  }

  private async assertVendor(tenantId: string, id: string) {
    const vendor = await this.prisma.vendor.findFirst({
      where: { id, tenant_id: tenantId },
      select: { id: true },
    });
    if (!vendor) throw new NotFoundException('Vendor not found');
  }

  private async assertFormat(tenantId: string, id: string) {
    const format = await this.prisma.orderFileFormat.findFirst({
      where: { id, tenant_id: tenantId },
      select: { id: true },
    });
    if (!format) throw new NotFoundException('Order file format not found');
  }
}
