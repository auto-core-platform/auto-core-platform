import { normalizeLocationCode } from '../../../inventory/location-mutation.helpers.js';
import { Injectable } from '@nestjs/common';
import type { Prisma, TyreWheelPosition } from '@prisma/client';
import {
  BadRequestError,
  NotFoundError,
} from '../../../common/errors/application-errors.js';
import { TenantContextService } from '../../../common/services/tenant-context.service.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { loadLatestTyreMeasurements } from '../../../tyre-storage/tyre-set-latest-measurement.js';
import { loadScopeIds } from '../articles/storage-scope.js';
import type { ScannerSiteTarget } from '../scanner-site-runner.service.js';
import { buildDepotFilter } from './depot-filter.js';
import type { DepotOrderView, DepotWheelView } from './depot-view.js';

/** Tyre racks the scanner may address (ADR-0044 section 4). */
export const DEPOT_STORAGE_TYPES = ['customer_storage'] as const;

const MAX_RESULTS = 50;
const FRONT_ORDER: readonly TyreWheelPosition[] = ['FL', 'FR', 'RL', 'RR'];

const setSelect = {
  id: true,
  number: true,
  label: true,
  season: true,
  dimension: true,
  brand: true,
  model: true,
  rim_type: true,
  dot_codes: true,
  status: true,
  vehicle_id: true,
  location_id: true,
  createdAt: true,
  condition_notes: true,
  customer: {
    select: { first_name: true, last_name: true, company_name: true },
  },
  vehicle: { select: { vin: true, plate: true, make: true, model: true } },
  location: { select: { code: true } },
} satisfies Prisma.TyreSetSelect;

type SetRow = Prisma.TyreSetGetPayload<{ select: typeof setSelect }>;

export type StorageInfoView = {
  code: string;
  name: string;
  orders: DepotOrderView[];
};

function customerName(customer: SetRow['customer']): string {
  return (
    customer.company_name?.trim() ||
    `${customer.first_name} ${customer.last_name}`.trim()
  );
}

/**
 * Read side of the depot operations (ADR-0044 section 9). Runs inside the explicit-site context of
 * `ScannerSiteRunner`, narrows to the request's site and warehouse root, and only reads.
 */
@Injectable()
export class ScannerDepotReadService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  /** Sets the filter matches. Label lookups need `tyre_qr_scan_enabled`; numbers, plates and names always work. */
  async find(
    filter: string | undefined,
    target: ScannerSiteTarget,
  ): Promise<DepotOrderView[]> {
    const tenantId = await this.tenantContext.getTenantId();
    const text = filter?.trim() ?? '';
    const settings = text
      ? await this.prisma.tyreStorageSettings.findFirst({
          where: { tenant_id: tenantId },
          select: { tyre_qr_scan_enabled: true },
        })
      : null;
    const conditions = text
      ? buildDepotFilter(text, settings?.tyre_qr_scan_enabled === true)
      : [];
    const rows = await this.prisma.tyreSet.findMany({
      where: {
        tenant_id: tenantId,
        site_id: target.siteId,
        status: { not: 'DISPOSED' },
        AND: [
          await this.scopeWhere(target),
          ...(text ? [{ OR: conditions }] : []),
        ],
      },
      select: setSelect,
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      take: MAX_RESULTS,
    });
    return this.toViews(tenantId, target.siteId, rows, true);
  }

  /** One set by id, in the request's scope. */
  async findById(
    id: string | undefined,
    target: ScannerSiteTarget,
  ): Promise<DepotOrderView> {
    if (!id?.trim()) {
      throw new BadRequestError('Id is required');
    }
    const tenantId = await this.tenantContext.getTenantId();
    const row = await this.prisma.tyreSet.findFirst({
      where: {
        id: id.trim(),
        tenant_id: tenantId,
        site_id: target.siteId,
        ...(await this.scopeWhere(target)),
      },
      select: setSelect,
    });
    if (!row) {
      throw new NotFoundError('Depot order not found');
    }
    const [view] = await this.toViews(tenantId, target.siteId, [row], true);
    return view;
  }

  /** The rack (and every location below it) with the sets stored in it. */
  async storageInfo(
    code: string | undefined,
    target: ScannerSiteTarget,
  ): Promise<StorageInfoView> {
    const trimmed = code?.trim();
    if (!trimmed) {
      throw new BadRequestError('Code is required');
    }
    const tenantId = await this.tenantContext.getTenantId();
    const location = await this.resolveStorage(trimmed, target);
    const ids = await loadScopeIds(this.prisma, target.siteId, location.id);
    const rows = await this.prisma.tyreSet.findMany({
      where: {
        tenant_id: tenantId,
        site_id: target.siteId,
        status: 'IN_STORAGE',
        location_id: { in: [...ids] },
      },
      select: setSelect,
      orderBy: [{ location: { code: 'asc' } }, { number: 'asc' }],
      take: MAX_RESULTS * 4,
    });
    return {
      code: location.code,
      name: location.name,
      orders: await this.toViews(tenantId, target.siteId, rows, true),
    };
  }

  /** A tyre rack of the request's scope by code, or a type-4 error. */
  async resolveStorage(code: string, target: ScannerSiteTarget) {
    const location = await this.prisma.storageLocation.findFirst({
      where: {
        site_id: target.siteId,
        code: normalizeLocationCode(code),
        deletedAt: null,
        type: { in: [...DEPOT_STORAGE_TYPES] },
      },
      select: { id: true, code: true, name: true, type: true },
    });
    const scope = await this.scopeIds(target);
    if (!location || !scope.has(location.id)) {
      throw new NotFoundError('Storage not found');
    }
    return location;
  }

  private scopeIds(target: ScannerSiteTarget): Promise<Set<string>> {
    return loadScopeIds(this.prisma, target.siteId, target.warehouseLocationId);
  }

  /** Sets outside any rack stay visible; stored sets must lie in the warehouse root, if the mapping has one. */
  private async scopeWhere(
    target: ScannerSiteTarget,
  ): Promise<Prisma.TyreSetWhereInput> {
    if (!target.warehouseLocationId) {
      return {};
    }
    const scope = await this.scopeIds(target);
    return {
      OR: [{ location_id: null }, { location_id: { in: [...scope] } }],
    };
  }

  private async toViews(
    tenantId: string,
    siteId: string,
    rows: SetRow[],
    withRelated: boolean,
  ): Promise<DepotOrderView[]> {
    if (rows.length === 0) {
      return [];
    }
    const ids = rows.map((row) => row.id);
    const [measurements, changes, notes, related] = await Promise.all([
      loadLatestTyreMeasurements(this.prisma, { tenantId, siteId }, ids),
      this.latestEvents(ids, { notIn: ['INSPECTED', 'OWNER_CHANGED'] }),
      this.latestEvents(ids, 'INSPECTED'),
      withRelated
        ? this.relatedSets(tenantId, siteId, rows)
        : new Map<string, SetRow>(),
    ]);
    const relatedViews = await this.toViews(
      tenantId,
      siteId,
      [...new Map([...related.values()].map((r) => [r.id, r])).values()],
      false,
    );
    return rows.map((row) =>
      toView(row, {
        changedAt: changes.get(row.id)?.occurred_at ?? null,
        damageNotes: notes.get(row.id)?.note ?? '',
        readings: measurements.get(row.id)?.wheels ?? [],
        related:
          relatedViews.find((view) => view.id === related.get(row.id)?.id) ??
          null,
      }),
    );
  }

  /** Latest event per set of the given kind. */
  private async latestEvents(
    ids: string[],
    eventType: Prisma.EnumTyreSetEventTypeFilter | 'INSPECTED',
  ) {
    const events = await this.prisma.tyreSetEvent.findMany({
      where: { tyre_set_id: { in: ids }, event_type: eventType },
      orderBy: [{ occurred_at: 'desc' }, { createdAt: 'desc' }],
      distinct: ['tyre_set_id'],
      select: { tyre_set_id: true, occurred_at: true, note: true },
    });
    return new Map(events.map((event) => [event.tyre_set_id, event]));
  }

  /** For each set, the vehicle's other set that is in storage: the one a swap takes out. */
  private async relatedSets(
    tenantId: string,
    siteId: string,
    rows: SetRow[],
  ): Promise<Map<string, SetRow>> {
    const vehicleIds = [
      ...new Set(rows.flatMap((r) => (r.vehicle_id ? [r.vehicle_id] : []))),
    ];
    if (vehicleIds.length === 0) {
      return new Map();
    }
    const stored = await this.prisma.tyreSet.findMany({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        status: 'IN_STORAGE',
        vehicle_id: { in: vehicleIds },
      },
      select: setSelect,
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
    });
    const bySet = new Map<string, SetRow>();
    for (const row of rows) {
      const other = stored.find(
        (s) => s.vehicle_id === row.vehicle_id && s.id !== row.id,
      );
      if (other) {
        bySet.set(row.id, other);
      }
    }
    return bySet;
  }
}

type ViewParts = {
  changedAt: Date | null;
  damageNotes: string;
  readings: Parameters<typeof wheelViews>[1];
  related: DepotOrderView | null;
};

function vehicleView(vehicle: SetRow['vehicle']): DepotOrderView['vehicle'] {
  return vehicle
    ? {
        vin: vehicle.vin ?? '',
        plate: vehicle.plate ?? '',
        model: `${vehicle.make} ${vehicle.model}`.trim(),
      }
    : null;
}

function toView(row: SetRow, parts: ViewParts): DepotOrderView {
  return {
    id: row.id,
    number: row.number,
    label: row.label,
    season: row.season,
    status: row.status,
    dotCodes: row.dot_codes,
    createdAt: row.createdAt,
    storageCode: row.location?.code ?? '',
    storageChangedAt: parts.changedAt,
    notes: row.condition_notes,
    damageNotes: parts.damageNotes,
    customerName: customerName(row.customer),
    vehicle: vehicleView(row.vehicle),
    brand: row.brand,
    model: row.model,
    dimension: row.dimension,
    rimType: row.rim_type,
    wheels: wheelViews(row, parts.readings),
    allowRemoveFromStorage: row.status === 'IN_STORAGE',
    related: parts.related,
  };
}

function wheelViews(
  row: SetRow,
  readings: ReadonlyArray<{
    position: TyreWheelPosition;
    tread_middle_mm: Prisma.Decimal;
    dot: string | null;
    damages: string[];
  }>,
): Record<'FL' | 'FR' | 'RL' | 'RR', DepotWheelView> {
  const view = (position: 'FL' | 'FR' | 'RL' | 'RR'): DepotWheelView => {
    const reading = readings.find((r) => r.position === position);
    return {
      dot: row.dot_codes[FRONT_ORDER.indexOf(position)] || (reading?.dot ?? ''),
      profileDepth: reading ? reading.tread_middle_mm.toFixed(2) : null,
      damages: reading?.damages ?? [],
    };
  };
  return { FL: view('FL'), FR: view('FR'), RL: view('RL'), RR: view('RR') };
}
