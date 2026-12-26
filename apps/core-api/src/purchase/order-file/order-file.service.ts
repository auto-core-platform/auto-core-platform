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
import {
  buildFile,
  columnsOf,
  specOf,
  usesShortNumber,
} from './order-file.build.js';
import {
  groupLines,
  isFullyConfirmed,
  isNotAtSupplier,
  isPerFileOrder,
  sameSnapshot,
  snapshotOf,
  uploadStateOf,
  wasSentClassically,
  type Upload,
} from './order-file.lines.js';
import {
  formatFor,
  loadOrder,
  loadSettings,
  orderTypesOf,
  toSnapshot,
  type FileNumbers,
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

type StoredFile = {
  setting_id: string;
  line_snapshot: Prisma.JsonValue;
  file_counter: number;
  short_number: number | null;
};

interface OrderGroup {
  setting: LoadedSetting;
  lines: OrderFileLine[];
}

interface GroupState {
  loaded: LoadedOrder;
  files: StoredFile[];
  uploads: Upload[];
  lineIds: ReadonlySet<string>;
}

const snapshotFor = (loaded: LoadedOrder, lines: OrderFileLine[]) =>
  snapshotOf(lines, loaded.order.order_type, loaded.order.back_order_allowed);

const orderRef = ({ order }: LoadedOrder) => ({
  orderType: order.order_type,
  backOrder: order.back_order_allowed,
});

/** Downloaded files of this setting, or of any setting that named one of these lines. */
function filesNaming(files: StoredFile[], { setting, lines }: OrderGroup) {
  const ids = new Set(lines.map((line) => line.id));
  return files.filter(
    (file) =>
      file.setting_id === setting.id ||
      toSnapshot(file.line_snapshot).lines.some((line) => ids.has(line.id)),
  );
}

/** The next short number of the setting's range; `null` without a range or once it is used up. */
function nextShortNumber(
  setting: Pick<
    LoadedSetting,
    'short_number_from' | 'short_number_to' | 'last_short_number'
  >,
): number | null {
  const { short_number_from: from, short_number_to: to } = setting;
  if (from === null || to === null) return null;
  const next = Math.max((setting.last_short_number ?? 0) + 1, from);
  return next <= to ? next : null;
}

/** A downloaded order keeps its numbers; before the first download they are the next ones. */
function numbersFor(files: StoredFile[], setting: LoadedSetting): FileNumbers {
  const own = files.find((file) => file.setting_id === setting.id);
  return own
    ? { fileCounter: own.file_counter, shortNumber: own.short_number }
    : {
        fileCounter: setting.last_file_counter + 1,
        shortNumber: nextShortNumber(setting),
      };
}

/** One supplier setting of the order, as the order page shows it. */
function toFileGroup(
  { loaded, files, uploads, lineIds }: GroupState,
  group: OrderGroup,
) {
  const { setting, lines } = group;
  const state = uploadStateOf(
    setting.id,
    snapshotFor(loaded, lines),
    uploads,
    lineIds,
  );
  const format = formatFor(setting, loaded.order.order_type);
  return {
    settingId: setting.id,
    method: setting.method,
    brandNames: [...new Set(lines.flatMap((line) => line.brandName ?? []))],
    formatName: format?.name ?? null,
    portalUrl: setting.portal_url,
    lines: lines.map(({ lineNumber, partNumber, quantity, description }) => ({
      lineNumber,
      partNumber,
      quantity,
      description,
    })),
    issues:
      buildFile(loaded, setting, lines, numbersFor(files, setting))?.issues ??
      [],
    downloadCount: filesNaming(files, group).length,
    needsDownload:
      setting.method === 'FILE' &&
      !files.some((file) => file.setting_id === setting.id),
    alreadyOrdered: state.ordered,
    uploadedAt: state.uploadedAt,
    portalOrderNumber: state.portalOrderNumber,
    changed: state.changed,
  };
}

/**
 * The numbers of a new file, reserved in the download's transaction: the setting row stays locked until the file
 * is stored, so two orders never get the same counter.
 */
async function reserveNumbers(
  tx: Prisma.TransactionClient,
  tenantId: string,
  setting: LoadedSetting,
  wantsShortNumber: boolean,
): Promise<FileNumbers> {
  const where = { id: setting.id, tenant_id: tenantId };
  const locked = await tx.vendorOrderSetting.update({
    where,
    data: { last_file_counter: { increment: 1 } },
  });
  const fileCounter = locked.last_file_counter;
  if (!wantsShortNumber || locked.short_number_from === null) {
    return { fileCounter, shortNumber: null };
  }
  const shortNumber = nextShortNumber(locked);
  if (shortNumber === null) {
    throw reject(
      CODES.ORDER_SHORT_NUMBERS_USED_UP,
      'The number range for short order numbers is used up.',
    );
  }
  await tx.vendorOrderSetting.update({
    where,
    data: { last_short_number: shortNumber },
  });
  return { fileCounter, shortNumber };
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
    const { loaded, settings, grouped, uploads } = state;
    const { order } = loaded;
    const base = {
      orderType: order.order_type,
      backOrderAllowed: order.back_order_allowed,
    };
    if (wasSentClassically(order.status, uploads.length)) {
      return {
        ...base,
        perFile: false,
        asksBackOrder: false,
        orderTypes: [],
        missingBrands: [],
        notAtSupplier: false,
        files: [],
      };
    }
    return {
      ...base,
      perFile: isPerFileOrder(grouped, settings),
      asksBackOrder: grouped.groups.some(({ setting }) => {
        const format = formatFor(setting, order.order_type);
        return format
          ? columnsOf(specOf(format)).some((c) => c.field === 'backOrder')
          : false;
      }),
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
      notAtSupplier: isNotAtSupplier(
        snapshotFor(loaded, loaded.lines).lines,
        orderRef(loaded),
        uploads,
        order.status !== PurchaseOrderStatus.DRAFT,
      ),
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

  async setOrderOptions(
    orderId: string,
    options: { orderType?: string | null; backOrderAllowed?: boolean },
  ) {
    const [tenantId, siteId] = await this.scope();
    const { count } = await this.prisma.purchaseOrder.updateMany({
      where: {
        id: orderId,
        tenant_id: tenantId,
        site_id: siteId,
        status: { in: OPEN_STATUSES },
      },
      data: {
        order_type:
          options.orderType === undefined
            ? undefined
            : options.orderType || null,
        back_order_allowed: options.backOrderAllowed,
      },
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
      const { loaded, files } = state;
      const format = formatFor(group.setting, loaded.order.order_type);
      if (group.setting.method !== 'FILE' || !format) {
        throw reject(
          CODES.ORDER_FILE_NOT_APPLICABLE,
          'This supplier setting has no order file.',
        );
      }
      const ordered = toFileGroup(state, group).alreadyOrdered;
      if (!repeat && (ordered || filesNaming(files, group).length > 0)) {
        throw reject(
          CODES.ORDER_FILE_ALREADY_DOWNLOADED,
          'This file was downloaded before.',
        );
      }
      const numbers = files.some((f) => f.setting_id === settingId)
        ? numbersFor(files, group.setting)
        : await reserveNumbers(
            tx,
            tenantId,
            group.setting,
            usesShortNumber(specOf(format)),
          );
      const file = buildFile(loaded, group.setting, group.lines, numbers);
      if (!file || file.issues.length > 0) {
        throw new UnprocessableEntityException({
          code: CODES.ORDER_FILE_LINES_INVALID,
          message: 'Some lines do not fit the file format.',
        });
      }
      await tx.purchaseOrderFile.create({
        data: {
          tenant_id: tenantId,
          purchase_order_id: orderId,
          setting_id: settingId,
          filename: file.filename,
          content: new Uint8Array(file.content),
          sha256: createHash('sha256').update(file.content).digest('hex'),
          line_snapshot: snapshotFor(
            loaded,
            group.lines,
          ) as unknown as Prisma.InputJsonValue,
          file_counter: numbers.fileCounter,
          short_number: numbers.shortNumber,
          created_by_user_id: userId,
        },
      });
      return file;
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
      const existing = state.uploadRows.find((u) => u.setting_id === settingId);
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
      await this.releaseLines(tx, tenantId, state, group);
      await this.markSentWhenComplete(tx, tenantId, siteId, orderId);
    });
    return this.overview(orderId);
  }

  /** Lines now confirmed here, and lines of settings the order no longer has, leave the other confirmations. */
  private async releaseLines(
    tx: Prisma.TransactionClient,
    tenantId: string,
    state: Awaited<ReturnType<OrderFileService['load']>>,
    group: OrderGroup,
  ) {
    const confirmed = new Set(group.lines.map((line) => line.id));
    const inUse = new Set(state.grouped.groups.map((g) => g.setting.id));
    const others = state.uploadRows.filter(
      (row) => row.setting_id !== group.setting.id,
    );
    for (const row of others) {
      const snapshot = toSnapshot(row.line_snapshot);
      const lines = snapshot.lines.filter(
        (line) =>
          !confirmed.has(line.id) &&
          (state.lineIds.has(line.id) || inUse.has(row.setting_id)),
      );
      if (lines.length === snapshot.lines.length) continue;
      await tx.purchaseOrderUpload.update({
        where: { id: row.id, tenant_id: tenantId },
        data: {
          line_snapshot: {
            ...snapshot,
            lines,
          },
        },
      });
    }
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
      snapshotFor(state.loaded, state.loaded.lines).lines,
      orderRef(state.loaded),
      state.uploads,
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
    const closed =
      !OPEN_STATUSES.includes(order.status) ||
      wasSentClassically(order.status, state.uploads.length);
    if (!group || closed) {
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
      return snapshotFor(state.loaded, group.lines);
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
      select: {
        setting_id: true,
        line_snapshot: true,
        file_counter: true,
        short_number: true,
      },
    });
    const uploadRows = await db.purchaseOrderUpload.findMany({ where });
    const uploads: Upload[] = uploadRows.map((row) => ({
      setting_id: row.setting_id,
      snapshot: toSnapshot(row.line_snapshot),
      confirmedAt: row.confirmed_at,
      portalOrderNumber: row.portal_order_number,
    }));
    const grouped = groupLines(loaded.lines, settings);
    const lineIds: ReadonlySet<string> = new Set(
      loaded.lines.map((line) => line.id),
    );
    return { loaded, settings, grouped, files, uploads, uploadRows, lineIds };
  }

  private scope(): Promise<[string, string]> {
    return Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
  }
}
