import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  UnprocessableEntityException,
} from '@nestjs/common';
import { PurchaseOrderStatus, type Prisma } from '@prisma/client';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { resolveCurrentUser } from '../../site/site.authorization.js';
import { SiteContextService } from '../../site/site-context.service.js';
import { assertVendorActiveForOrdering } from '../purchase-order-guards.helpers.js';
import { lockPurchaseOrderHeader } from '../purchase-lock.helpers.js';
import { executeMarkAsSent } from '../purchase-order-mutation.helpers.js';
import { ORDER_FILE_ERROR_CODES as CODES } from './order-file.constants.js';
import type {
  OrderFileIssue,
  OrderFileIssueCode,
  OrderFileSpec,
} from './order-file.format.js';
import { ORDER_FILE_FORMATTERS } from './order-file.formatter.js';
import {
  groupLines,
  isFullyConfirmed,
  isNotAtSupplier,
  isPerFileOrder,
  sameSnapshot,
  snapshotOf,
  type LineSnapshot,
} from './order-file.lines.js';
import {
  loadOrder,
  loadSettings,
  orderTypesOf,
  toRows,
  toSnapshot,
  type LoadedOrder,
  type LoadedSetting,
  type OrderFileLine,
} from './order-file.loader.js';
import type { OrderFilesResponseDto } from '../dto/order-file.dto.js';

const OPEN_STATUSES: PurchaseOrderStatus[] = [
  PurchaseOrderStatus.DRAFT,
  PurchaseOrderStatus.SENT,
  PurchaseOrderStatus.PARTIAL,
];

const reject = (code: string, message: string) =>
  new ConflictException({ code, message });

function buildFile(
  loaded: LoadedOrder,
  setting: LoadedSetting,
  lines: OrderFileLine[],
) {
  const format = setting.format;
  const formatter = format && ORDER_FILE_FORMATTERS[format.kind];
  if (setting.method !== 'FILE' || !format || !formatter) return null;
  const spec = format.spec as unknown as OrderFileSpec;
  const rows = toRows(loaded, lines, setting);
  const { content, issues } = formatter.render(rows, spec);
  const unknownType =
    Boolean(loaded.order.order_type) &&
    spec.columns.some((column) => column.field === 'orderType') &&
    !orderTypesOf(setting.order_types).some(
      (type) => type.name === loaded.order.order_type,
    );
  // An issue of a line, not an API error code.
  const unknownIssue: OrderFileIssueCode = 'UNKNOWN_ORDER_TYPE';
  const typeIssues: OrderFileIssue[] = unknownType
    ? rows.map((row) => ({
        line: Number(row.lineNumber),
        field: 'orderType',
        code: unknownIssue,
      }))
    : [];
  return {
    content,
    issues: [...issues, ...typeIssues],
    extension: formatter.extension(spec),
    charset: spec.charset.replace('-bom', ''),
  };
}

/** When the file was confirmed as uploaded, and whether the lines changed since. */
function uploadState(
  upload: GroupState['uploads'][number] | undefined,
  current: LineSnapshot,
) {
  if (!upload) {
    return { uploadedAt: null, portalOrderNumber: null, changed: false };
  }
  return {
    uploadedAt: upload.confirmed_at,
    portalOrderNumber: upload.portal_order_number,
    changed: !sameSnapshot(toSnapshot(upload.line_snapshot), current),
  };
}

/** One supplier setting of the order, as the order page shows it. */
function toFileGroup(
  { loaded, files, uploads }: GroupState,
  { setting, lines }: OrderGroup,
) {
  return {
    settingId: setting.id,
    method: setting.method,
    brandNames: [...new Set(lines.flatMap((line) => line.brandName ?? []))],
    formatName: setting.format?.name ?? null,
    portalUrl: setting.portal_url,
    lines: lines.map(({ lineNumber, partNumber, quantity, description }) => ({
      lineNumber,
      partNumber,
      quantity,
      description,
    })),
    issues: buildFile(loaded, setting, lines)?.issues ?? [],
    downloadCount: files.filter((f) => f.setting_id === setting.id).length,
    ...uploadState(
      uploads.find((u) => u.setting_id === setting.id),
      snapshotOf(lines, loaded.order.order_type),
    ),
  };
}

interface OrderGroup {
  setting: LoadedSetting;
  lines: OrderFileLine[];
}

interface GroupState {
  loaded: LoadedOrder;
  files: { setting_id: string }[];
  uploads: {
    setting_id: string;
    line_snapshot: Prisma.JsonValue;
    confirmed_at: Date;
    portal_order_number: string | null;
  }[];
}

/** AUT-4579: order files per supplier setting, their downloads and the confirmation that they were uploaded. */
@Injectable()
export class OrderFileService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
    @Inject(SiteContextService)
    private readonly siteContext: SiteContextService,
  ) {}

  async overview(orderId: string): Promise<OrderFilesResponseDto> {
    const [tenantId, siteId] = await this.scope();
    const state = await this.load(this.prisma, tenantId, siteId, orderId);
    const { loaded, settings, grouped, uploads, current } = state;
    const confirmed = uploads.map((upload) => ({
      setting_id: upload.setting_id,
      snapshot: toSnapshot(upload.line_snapshot),
    }));
    const sent = loaded.order.status !== PurchaseOrderStatus.DRAFT;
    return {
      perFile: isPerFileOrder(grouped, settings),
      orderType: loaded.order.order_type,
      orderTypes: [
        ...new Set(
          grouped.groups.flatMap((group) =>
            orderTypesOf(group.setting.order_types).map((type) => type.name),
          ),
        ),
      ],
      missingBrands: settings.length
        ? [...new Set(grouped.unassigned.map((line) => line.brandName ?? ''))]
        : [],
      notAtSupplier: isNotAtSupplier(current, confirmed, sent),
      files: grouped.groups.map((group) => toFileGroup(state, group)),
    };
  }

  /** The classic send and "mark as sent" would skip the files of the other brands. */
  async assertClassicSendAllowed(orderId: string): Promise<void> {
    const [tenantId, siteId] = await this.scope();
    const order = await this.prisma.purchaseOrder.findFirst({
      where: { id: orderId, tenant_id: tenantId, site_id: siteId },
      select: { vendor_id: true },
    });
    // A missing order gets its 404 from the send itself.
    if (!order) return;
    const nonEmail = await this.prisma.vendorOrderSetting.count({
      where: {
        tenant_id: tenantId,
        vendor_id: order.vendor_id,
        method: { not: 'EMAIL' },
      },
    });
    if (nonEmail === 0) return;
    if ((await this.overview(orderId)).perFile) {
      throw reject(
        CODES.ORDER_FILE_CONFIRM_REQUIRED,
        'Confirm the upload of each order file instead.',
      );
    }
  }

  async setOrderType(orderId: string, orderType: string | null) {
    const [tenantId, siteId] = await this.scope();
    const { count } = await this.prisma.purchaseOrder.updateMany({
      where: {
        id: orderId,
        tenant_id: tenantId,
        site_id: siteId,
        status: { in: OPEN_STATUSES },
      },
      data: { order_type: orderType || null },
    });
    if (count === 0) {
      throw reject(
        CODES.ORDER_FILE_NOT_APPLICABLE,
        'The order type can no longer be changed.',
      );
    }
    return this.overview(orderId);
  }

  async download(orderId: string, settingId: string, repeat: boolean) {
    return this.withOpenGroup(orderId, settingId, async (context) => {
      const { tx, tenantId, userId, state, group } = context;
      const file = buildFile(state.loaded, group.setting, group.lines);
      if (!file) {
        throw reject(
          CODES.ORDER_FILE_NOT_APPLICABLE,
          'This supplier setting has no order file.',
        );
      }
      if (file.issues.length > 0) {
        throw new UnprocessableEntityException({
          code: CODES.ORDER_FILE_LINES_INVALID,
          message: 'Some lines do not fit the file format.',
        });
      }
      if (!repeat && state.files.some((f) => f.setting_id === settingId)) {
        throw reject(
          CODES.ORDER_FILE_ALREADY_DOWNLOADED,
          'This file was downloaded before.',
        );
      }
      const brand = group.setting.brand?.name ?? 'default';
      const filename =
        `${state.loaded.order.order_number}-${brand}.${file.extension}`.replace(
          /[^A-Za-z0-9._-]+/g,
          '_',
        );
      await tx.purchaseOrderFile.create({
        data: {
          tenant_id: tenantId,
          purchase_order_id: orderId,
          setting_id: settingId,
          filename,
          content: new Uint8Array(file.content),
          sha256: createHash('sha256').update(file.content).digest('hex'),
          line_snapshot: snapshotOf(
            group.lines,
            state.loaded.order.order_type,
          ) as unknown as Prisma.InputJsonValue,
          created_by_user_id: userId,
        },
      });
      return { filename, content: file.content, charset: file.charset };
    });
  }

  /** Only this answer marks the order as sent; a second click changes nothing. */
  async confirm(
    orderId: string,
    settingId: string,
    portalOrderNumber: string | null,
  ) {
    await this.withOpenGroup(orderId, settingId, async (context) => {
      const { tx, tenantId, siteId, userId, state, group } = context;
      const snapshot = this.uploadedSnapshot(state, group);
      const existing = state.uploads.find((u) => u.setting_id === settingId);
      const unchanged =
        existing && sameSnapshot(toSnapshot(existing.line_snapshot), snapshot);
      const data = {
        line_snapshot: snapshot as unknown as Prisma.InputJsonValue,
        confirmed_by_user_id: userId,
        confirmed_at: new Date(),
        portal_order_number: portalOrderNumber || null,
      };
      if (!existing) {
        await tx.purchaseOrderUpload.create({
          data: {
            tenant_id: tenantId,
            purchase_order_id: orderId,
            setting_id: settingId,
            ...data,
          },
        });
      } else if (!unchanged) {
        await tx.purchaseOrderUpload.update({
          where: { id: existing.id, tenant_id: tenantId },
          data,
        });
      } else if (portalOrderNumber && !existing.portal_order_number) {
        await tx.purchaseOrderUpload.update({
          where: { id: existing.id, tenant_id: tenantId },
          data: { portal_order_number: portalOrderNumber },
        });
      }
      await this.markSentWhenComplete(tx, tenantId, siteId, orderId);
    });
    return this.overview(orderId);
  }

  private async actor() {
    const [tenantId, siteId] = await this.scope();
    const user = await resolveCurrentUser(
      this.prisma,
      this.tenantContext,
      tenantId,
    );
    return { tenantId, siteId, userId: user?.id ?? null };
  }

  /** Runs a change of one order file under the order lock, so a double click waits for the first one. */
  private async withOpenGroup<T>(
    orderId: string,
    settingId: string,
    change: (context: {
      tx: Prisma.TransactionClient;
      tenantId: string;
      siteId: string;
      userId: string | null;
      state: Awaited<ReturnType<OrderFileService['load']>>;
      group: ReturnType<OrderFileService['openGroup']>;
    }) => Promise<T>,
  ): Promise<T> {
    const { tenantId, siteId, userId } = await this.actor();
    return this.prisma.$transaction(async (tx) => {
      await lockPurchaseOrderHeader(tx, tenantId, orderId);
      const state = await this.load(tx, tenantId, siteId, orderId);
      const group = this.openGroup(state, settingId);
      return change({ tx, tenantId, siteId, userId, state, group });
    });
  }

  private async markSentWhenComplete(
    tx: Prisma.TransactionClient,
    tenantId: string,
    siteId: string,
    orderId: string,
  ) {
    const state = await this.load(tx, tenantId, siteId, orderId);
    if (state.loaded.order.status !== PurchaseOrderStatus.DRAFT) return;
    const complete = isFullyConfirmed(
      state.current,
      state.uploads.map((upload) => ({
        setting_id: upload.setting_id,
        snapshot: toSnapshot(upload.line_snapshot),
      })),
      state.grouped.unassigned.length,
    );
    if (complete) {
      await executeMarkAsSent(tx, orderId, tenantId, siteId, true);
    }
  }

  private openGroup(
    state: Awaited<ReturnType<OrderFileService['load']>>,
    settingId: string,
  ) {
    const { order } = state.loaded;
    const group = state.grouped.groups.find((g) => g.setting.id === settingId);
    if (!group || !OPEN_STATUSES.includes(order.status)) {
      throw reject(
        CODES.ORDER_FILE_NOT_APPLICABLE,
        'The order has nothing to upload for this setting.',
      );
    }
    if (order.status === PurchaseOrderStatus.DRAFT) {
      assertVendorActiveForOrdering(order.vendor);
    }
    return group;
  }

  /** A file setting confirms what was in the downloaded file, the others the lines as they are now. */
  private uploadedSnapshot(
    state: Awaited<ReturnType<OrderFileService['load']>>,
    group: ReturnType<OrderFileService['openGroup']>,
  ) {
    if (group.setting.method !== 'FILE') {
      return snapshotOf(group.lines, state.loaded.order.order_type);
    }
    const file = state.files.find((f) => f.setting_id === group.setting.id);
    if (!file) {
      throw new BadRequestException({
        code: CODES.ORDER_FILE_NOT_DOWNLOADED,
        message: 'Download the order file first.',
      });
    }
    return toSnapshot(file.line_snapshot);
  }

  private async load(
    db: Prisma.TransactionClient,
    tenantId: string,
    siteId: string,
    orderId: string,
  ) {
    const loaded = await loadOrder(db, tenantId, siteId, orderId);
    const where = { tenant_id: tenantId, purchase_order_id: orderId };
    const settings = await loadSettings(db, tenantId, loaded.order.vendor_id);
    const files = await db.purchaseOrderFile.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      select: { setting_id: true, line_snapshot: true },
    });
    const uploads = await db.purchaseOrderUpload.findMany({ where });
    const grouped = groupLines(loaded.lines, settings);
    const current = grouped.groups.map(({ setting, lines }) => ({
      settingId: setting.id,
      snapshot: snapshotOf(lines, loaded.order.order_type),
    }));
    return { loaded, settings, grouped, files, uploads, current };
  }

  private scope(): Promise<[string, string]> {
    return Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
  }
}
