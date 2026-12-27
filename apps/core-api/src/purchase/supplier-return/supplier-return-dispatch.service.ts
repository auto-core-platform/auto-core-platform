import { Injectable, Logger } from '@nestjs/common';
import { SupplierReturnStatus, type Prisma } from '@prisma/client';
import type { DisplayLanguage } from '../../common/i18n/display-language.js';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { isPlainEmailAddress } from '../../notifications/email/email-address.js';
import { EmailProviderResolver } from '../../notifications/email/email-provider.resolver.js';
import { TypstRenderer } from '../../pdf-typst/typst-renderer.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { loadSiteBuyer } from '../purchase-mail.shared.js';
import { SiteContextService } from '../../site/site-context.service.js';
import type {
  SendSupplierReturnDto,
  SupplierReturnChannelDto,
  SupplierReturnDto,
} from '../dto/supplier-return.dto.js';
import { deliverPurchaseEmail } from '../purchase-email.js';
import {
  ORDER_FILE_FORMATTERS,
  orderFileName,
} from '../order-file/order-file.formatter.js';
import { specOf } from '../order-file/order-file.build.js';
import { formatFor, loadSettings } from '../order-file/order-file.loader.js';
import { buildReturnDocument, returnText } from './supplier-return.document.js';
import { returnInvalid, returnStateInvalid } from './supplier-return.errors.js';
import {
  loadReturn,
  toReturnDto,
  type ReturnRow,
} from './supplier-return.loader.js';
import { shipQuantity, statusAfterChange } from './supplier-return.rules.js';
import {
  SupplierReturnStockService,
  type StockScope,
} from './supplier-return-stock.service.js';

type Tx = Prisma.TransactionClient;

/** A dispatch that did not finish blocks a second one only for this long. */
const SEND_CLAIM_MS = 2 * 60 * 1000;

/** AUT-3298: how a return leaves: e-mail, file or portal, the way the brand is ordered. */
@Injectable()
export class SupplierReturnDispatchService {
  private readonly logger = new Logger(SupplierReturnDispatchService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly stock: SupplierReturnStockService,
    private readonly typst: TypstRenderer,
    private readonly providers: EmailProviderResolver,
  ) {}

  async channel(id: string): Promise<SupplierReturnChannelDto> {
    const scope = await this.scope();
    const row = await loadReturn(this.prisma, scope, id);
    const { setting } = await this.settingFor(scope.tenantId, row);
    return {
      method: setting?.method ?? 'EMAIL',
      portalUrl: setting?.portal_url ?? null,
    };
  }

  async pdf(id: string, language: DisplayLanguage) {
    const scope = await this.scope();
    const row = await loadReturn(this.prisma, scope, id);
    return {
      filename: `${row.return_number}.pdf`,
      pdf: await this.render(scope, row, language),
    };
  }

  /** The lines as a file in the format this brand is ordered in. */
  async file(id: string) {
    const scope = await this.scope();
    const row = await loadReturn(this.prisma, scope, id);
    const { setting, brandName } = await this.settingFor(scope.tenantId, row);
    const format =
      setting?.method === 'FILE' ? formatFor(setting, null) : undefined;
    const formatter = format && ORDER_FILE_FORMATTERS[format.kind];
    if (!setting || !format || !formatter) throw returnStateInvalid();
    const spec = specOf(format);
    const parts = row.lines.filter((line) => shipQuantity(line).gt(0));
    const vendor = await this.prisma.vendor.findFirst({
      where: { id: row.vendor_id, tenant_id: scope.tenantId },
      select: { own_customer_number: true },
    });
    const { content, issues } = formatter.render(
      parts.map((line, index) => ({
        customerNumber:
          setting.customer_number ?? vendor?.own_customer_number ?? '',
        orderNumber: row.return_number,
        lineNumber: String(index + 1),
        partNumber: line.part_number ?? '',
        quantity: shipQuantity(line).toString(),
        unit: '',
        orderType: '',
        wantedDate: null,
        reference: row.approval_number ?? '',
        description: line.description,
        orderDate: row.createdAt,
        vin: '',
        storagePlace: '',
        backOrder: false,
        brandPrefix: setting.brand_prefix ?? '',
        shortOrderNumber: '',
        fileCounter: '1',
      })),
      spec,
    );
    if (issues.length > 0) {
      throw returnInvalid('SUPPLIER_RETURN_QUANTITY_INVALID');
    }
    return {
      filename: orderFileName(
        `${row.return_number}_{brand}`,
        { brand: brandName ?? row.vendor.name },
        formatter.extension(spec),
      ),
      content,
      charset: spec.charset.replace('-bom', ''),
    };
  }

  async send(
    id: string,
    dto: SendSupplierReturnDto,
  ): Promise<SupplierReturnDto> {
    const scope = await this.scope();
    const row = await loadReturn(this.prisma, scope, id);
    this.assertSendable(row);
    const reference = dto.portalReference?.trim() || null;
    if (dto.via === 'PORTAL' && !reference) {
      throw returnInvalid('SUPPLIER_RETURN_PORTAL_REFERENCE_REQUIRED');
    }
    if (dto.via === 'EMAIL') await this.email(scope, row, dto);
    await this.prisma.$transaction((tx) =>
      this.ship(tx, scope, id, { via: dto.via, reference }),
    );
    return toReturnDto(await loadReturn(this.prisma, scope, id));
  }

  private assertSendable(row: ReturnRow): void {
    if (row.status !== SupplierReturnStatus.OPEN) throw returnStateInvalid();
    if (row.lines.every((line) => shipQuantity(line).lte(0))) {
      throw returnInvalid('SUPPLIER_RETURN_NOTHING_TO_SEND');
    }
  }

  /** The stock goes down when the goods leave, in the same transaction as the status. */
  private async ship(
    tx: Tx,
    scope: StockScope,
    id: string,
    how: { via: string; reference: string | null },
  ): Promise<void> {
    const claimed = await tx.supplierReturn.updateMany({
      where: {
        id,
        tenant_id: scope.tenantId,
        site_id: scope.siteId,
        status: SupplierReturnStatus.OPEN,
      },
      data: {
        status: SupplierReturnStatus.SENT,
        sent_at: new Date(),
        sent_via: how.via,
        portal_reference: how.reference,
        send_started_at: null,
      },
    });
    if (claimed.count !== 1) throw returnStateInvalid();
    const row = await loadReturn(tx, scope, id);
    for (const line of row.lines) {
      const units = shipQuantity(line);
      if (units.lte(0)) continue;
      await tx.supplierReturnLine.updateMany({
        where: { id: line.id, tenant_id: scope.tenantId },
        data: { shipped_quantity: units },
      });
      if (line.stocked && line.catalog_item_id) {
        await this.stock.ship(
          tx,
          scope,
          {
            itemId: line.catalog_item_id,
            quantity: units,
            unitCost: line.unit_cost,
          },
          row.return_number,
        );
      }
    }
    const after = await loadReturn(tx, scope, id);
    await tx.supplierReturn.updateMany({
      where: { id, tenant_id: scope.tenantId },
      data: { status: statusAfterChange(after.status, after.lines) },
    });
  }

  private async email(
    scope: StockScope,
    row: ReturnRow,
    dto: SendSupplierReturnDto,
  ): Promise<void> {
    const recipient = dto.recipient ?? row.vendor.email ?? '';
    if (!isPlainEmailAddress(recipient)) {
      throw returnInvalid('SUPPLIER_RETURN_EMAIL_MISSING');
    }
    const claimed = await this.prisma.supplierReturn.updateMany({
      where: {
        id: row.id,
        tenant_id: scope.tenantId,
        status: SupplierReturnStatus.OPEN,
        OR: [
          { send_started_at: null },
          { send_started_at: { lt: new Date(Date.now() - SEND_CLAIM_MS) } },
        ],
      },
      data: { send_started_at: new Date() },
    });
    if (claimed.count !== 1) throw returnStateInvalid();
    const language = dto.language ?? 'de';
    try {
      const buyer = await loadSiteBuyer(this.prisma, scope);
      await deliverPurchaseEmail(this.providers, this.logger, {
        recipient,
        buyer,
        ...returnText(row, buyer.name, language),
        tag: 'supplier-return',
        attachment: {
          filename: `${row.return_number}.pdf`,
          content: await this.render(scope, row, language),
        },
        idempotencyKey: `supplier-return-${row.id}`,
      });
    } catch (error) {
      await this.prisma.supplierReturn.updateMany({
        where: { id: row.id, tenant_id: scope.tenantId },
        data: { send_started_at: null },
      });
      throw error;
    }
  }

  private async render(
    scope: StockScope,
    row: ReturnRow,
    language: DisplayLanguage,
  ): Promise<Buffer> {
    const buyer = await loadSiteBuyer(this.prisma, scope);
    return this.typst.render({
      tenantId: scope.tenantId,
      ...buildReturnDocument(row, buyer.name, language),
    });
  }

  /** The setting of the one brand of the lines, else the supplier's default. */
  private async settingFor(tenantId: string, row: ReturnRow) {
    const ids = row.lines.flatMap((line) => line.catalog_item_id ?? []);
    const items = await this.prisma.catalogItem.findMany({
      where: { tenant_id: tenantId, id: { in: ids } },
      select: { brand_id: true, brand: { select: { name: true } } },
    });
    const brands = new Set(items.map((item) => item.brand_id));
    const brandId = brands.size === 1 ? [...brands][0] : null;
    const settings = await loadSettings(this.prisma, tenantId, row.vendor_id);
    const setting =
      settings.find(
        (candidate) => brandId !== null && candidate.brand_id === brandId,
      ) ?? settings.find((candidate) => candidate.brand_id === null);
    return {
      setting,
      brandName: brandId !== null ? items[0]?.brand?.name : undefined,
    };
  }

  private async scope(): Promise<StockScope> {
    return {
      tenantId: await this.tenantContext.getTenantId(),
      siteId: await this.siteContext.getSiteId(),
    };
  }
}
